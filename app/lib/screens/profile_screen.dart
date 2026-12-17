import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/server_dialog.dart';
import 'referee_screen.dart';
import 'splash_screen.dart';
import 'treasury_screen.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  Future<void> _load() async {
    try {
      await AppScope.read(context).refreshProfile();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<String?> _ask(String title, String initial, TextInputType keyboard) {
    final s = context.s;
    final ctrl = TextEditingController(text: initial);
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(title, style: RxText.display(18)),
        content: Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(controller: ctrl, autofocus: true, keyboardType: keyboard, style: RxText.mono(16)),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(s.t('cancel'), style: RxText.body(14))),
          TextButton(onPressed: () => Navigator.pop(ctx, ctrl.text.trim()), child: Text(s.t('save'), style: RxText.body(14, color: RxColors.flare))),
        ],
      ),
    );
  }

  Future<void> _update(Map<String, dynamic> change) async {
    final app = AppScope.read(context);
    try {
      await app.rpc('profile_update', change);
      await app.refreshProfile();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  void _copy(String text) {
    Clipboard.setData(ClipboardData(text: text));
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('copied'))));
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final p = app.profile ?? {};
    final trust = (p['trust'] ?? 100) as int;
    final email = (p['email'] ?? '') as String;
    final phone = (p['phone'] ?? '') as String;

    Widget row(String title, String value, IconData icon, VoidCallback onTap, {bool ltr = true}) => ListTile(
          title: Text(title, style: RxText.body(14, weight: FontWeight.w600)),
          subtitle: Directionality(
            textDirection: ltr ? TextDirection.ltr : Directionality.of(context),
            child: Text(value.isEmpty ? '—' : value, style: RxText.mono(12, color: RxColors.muted), overflow: TextOverflow.ellipsis),
          ),
          trailing: Icon(icon, size: 18, color: RxColors.muted),
          onTap: onTap,
        );

    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.xxl), children: [
          Row(children: [
            Avatar(name: app.username, size: 64, ring: RxColors.flare),
            const SizedBox(width: RxSpace.l),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(app.username, style: RxText.score(28), overflow: TextOverflow.ellipsis),
                ),
                const SizedBox(height: 6),
                CoinAmount(app.coins, size: 17),
              ]),
            ),
          ]),
          const SizedBox(height: RxSpace.xl),
          Panel(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Text(s.t('trust'), style: RxText.label(color: RxColors.bone)),
                const Spacer(),
                Text('$trust / 100', style: RxText.mono(14)),
              ]),
              const SizedBox(height: 10),
              ClipRRect(
                borderRadius: BorderRadius.circular(2),
                child: LinearProgressIndicator(
                  value: trust / 100,
                  minHeight: 4,
                  backgroundColor: RxColors.line,
                  color: trust >= 70 ? RxColors.win : trust >= 40 ? RxColors.gold : RxColors.flare,
                ),
              ),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          if (app.isTreasurer) ...[
            RxButton(
              label: s.t('treasury'),
              icon: Icons.account_balance_outlined,
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TreasuryScreen())),
            ),
            const SizedBox(height: RxSpace.m),
          ],
          if (app.isReferee) ...[
            RxButton(
              label: s.t('referee_panel'),
              secondary: true,
              icon: Icons.gavel_rounded,
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RefereeScreen())),
            ),
            const SizedBox(height: RxSpace.xl),
          ],
          SectionLabel(s.t('account')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              row(s.t('username'), app.username, Icons.edit_outlined, () async {
                final v = await _ask(s.t('edit_name'), app.username, TextInputType.text);
                if (v != null && v.isNotEmpty && v != app.username) _update({'username': v});
              }),
              const Divider(),
              row(s.t('email'), email, Icons.verified_outlined, () => _copy(email)),
              const Divider(),
              row(s.t('phone_optional'), phone, Icons.edit_outlined, () async {
                final v = await _ask(s.t('phone_optional'), phone, TextInputType.phone);
                if (v != null && v != phone) _update({'phone': v});
              }),
              const Divider(),
              row(s.t('my_id'), app.userId, Icons.copy_rounded, () => _copy(app.userId)),
              const Divider(),
              row(s.t('server_title'), app.serverLabel, Icons.dns_outlined, () async {
                if (await showServerDialog(context) && context.mounted) {
                  Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const SplashScreen()), (_) => false);
                }
              }),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('language')),
          Row(children: [
            for (final l in const [('ar', 'العربية'), ('en', 'English')])
              Padding(
                padding: const EdgeInsetsDirectional.only(end: 8),
                child: GestureDetector(
                  onTap: () => app.setLang(l.$1),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    decoration: BoxDecoration(
                      color: app.lang == l.$1 ? RxColors.bone : RxColors.surface,
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: app.lang == l.$1 ? RxColors.bone : RxColors.line),
                    ),
                    child: Text(l.$2, style: RxText.body(14, color: app.lang == l.$1 ? RxColors.ink : RxColors.bone, weight: FontWeight.w600)),
                  ),
                ),
              ),
          ]),
          const SizedBox(height: RxSpace.xxl),
          RxButton(
            label: s.t('sign_out'),
            secondary: true,
            icon: Icons.logout,
            onPressed: () async {
              await app.signOut();
              if (context.mounted) {
                Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const SplashScreen()), (_) => false);
              }
            },
          ),
        ]),
      ),
    );
  }
}
