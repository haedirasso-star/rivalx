import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../core/update.dart';
import '../widgets/app_update.dart';
import '../widgets/auth_fields.dart';
import '../widgets/common.dart';
import 'bets_screen.dart';
import 'splash_screen.dart';
import 'support_screen.dart';
import 'transfer_screen.dart';
import 'verify_screen.dart';

/// My account: picture (drawn avatars only), personal details, security, how RivalX
/// keeps things fair, language and sign out. No internal IDs or server details.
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

  Future<String?> _ask(String title, String initial, TextInputType keyboard, {String? note}) {
    final s = context.s;
    final ctrl = TextEditingController(text: initial);
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(title, style: RxText.display(18)),
        content: Directionality(
          textDirection: note == null ? TextDirection.ltr : Directionality.of(context),
          child: TextField(
            controller: ctrl,
            autofocus: true,
            keyboardType: keyboard,
            maxLength: note == null ? null : 20,
            style: note == null ? RxText.mono(16) : RxText.body(19, weight: FontWeight.w700),
            decoration: note == null ? null : InputDecoration(helperText: note, helperMaxLines: 3),
          ),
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

  Future<void> _pickAvatar() async {
    final app = AppScope.read(context);
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => _AvatarSheet(current: app.avatar, avatars: app.avatars),
    );
    if (picked != null && picked != app.avatar) {
      HapticFeedback.selectionClick();
      _update({'avatar': picked});
    }
  }

  Future<void> _changePassword() async {
    final changed = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (_) => const _PasswordSheet());
    if (changed == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('password_changed'))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final p = app.profile ?? {};
    final trust = (p['trust'] ?? 100) as int;
    final email = (p['email'] ?? '') as String;
    final phone = (p['phone'] ?? '') as String;

    // grouped settings rows: a coloured icon tile, the title, the value, a chevron
    Widget row(String title, String value, IconData icon, VoidCallback? onTap, {Widget? badge, Color tint = RxColors.flare}) => ListTile(
          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
          title: Text(title, style: RxText.body(14.5, weight: FontWeight.w700)),
          subtitle: value.isEmpty
              ? null
              : Directionality(
                  textDirection: TextDirection.ltr,
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(value, style: RxText.body(12.5, color: RxColors.muted), overflow: TextOverflow.ellipsis),
                  ),
                ),
          trailing: badge ?? (onTap == null ? null : Icon(Directionality.of(context) == TextDirection.rtl ? Icons.chevron_left_rounded : Icons.chevron_right_rounded, color: RxColors.muted)),
          onTap: onTap,
        );

    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, 130), children: [
          // Header card: picture, name, balance and match record
          Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(24),
              color: RxColors.surface,
              border: Border.all(color: RxColors.tint(0x14)),
            ),
            padding: const EdgeInsets.all(18),
            child: Column(children: [
              Row(children: [
                GestureDetector(
                  onTap: _pickAvatar,
                  child: Stack(clipBehavior: Clip.none, children: [
                    Avatar(name: app.username, avatar: app.avatar, size: 78, ring: RxColors.flare),
                    PositionedDirectional(
                      end: -2,
                      bottom: -2,
                      child: Container(
                        padding: const EdgeInsets.all(6),
                        decoration: BoxDecoration(gradient: RxColors.playGradient, shape: BoxShape.circle, border: Border.all(color: RxColors.ink, width: 2)),
                        child: const Icon(Icons.edit_rounded, size: 13, color: Colors.white),
                      ),
                    ),
                  ]),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Directionality(
                      textDirection: TextDirection.ltr,
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        Flexible(child: Text(shownName(app.username), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(26))),
                        if (app.isCreator) const Padding(padding: EdgeInsets.only(left: 6), child: VerifiedMark(size: 20)),
                      ]),
                    ),
                    const SizedBox(height: 4),
                    CoinAmount(app.coins, size: 16),
                    if (app.walletId.isNotEmpty)
                      GestureDetector(
                        onTap: () {
                          Clipboard.setData(ClipboardData(text: app.walletId));
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                        },
                        child: Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Directionality(
                            textDirection: TextDirection.ltr,
                            child: Row(mainAxisSize: MainAxisSize.min, children: [
                              Text('ID ${app.walletId}', style: RxText.mono(12.5, color: RxColors.muted)),

                            ]),
                          ),
                        ),
                      ),
                  ]),
                ),
              ]),
              const SizedBox(height: 18),
              Builder(builder: (context) {
                var games = 0, wins = 0;
                final ratings = (p['ratings'] as Map?) ?? const {};
                for (final r in ratings.values) {
                  if (r is Map) {
                    games += ((r['games'] ?? 0) as num).toInt();
                    wins += ((r['wins'] ?? 0) as num).toInt();
                  }
                }
                final rate = games == 0 ? 0 : (wins * 100 / games).round();
                return Row(children: [
                  _Fig(value: '$games', label: s.t('st_games')),
                  _Fig(value: '$wins', label: s.t('st_wins')),
                  _Fig(value: '$rate%', label: s.t('st_rate')),
                  _Fig(value: '$trust', label: s.t('trust'), color: trust >= 70 ? RxColors.win : trust >= 40 ? RxColors.gold : RxColors.flare),
                ]);
              }),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('personal_info')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              row(s.t('avatar'), '', Icons.face_retouching_natural, _pickAvatar, tint: RxColors.gold),
              const Divider(),
              row(s.t('username'), shownName(app.username), Icons.alternate_email_rounded, () async {
                final v = await _ask(s.t('edit_name'), shownName(app.username), TextInputType.name, note: s.t('e_bad_username'));
                if (v != null && v.isNotEmpty && v != shownName(app.username)) _update({'username': v});
              }),
              const Divider(),
              row(s.t('phone_optional'), phone, Icons.phone_iphone_rounded, () async {
                final v = await _ask(s.t('phone_optional'), phone, TextInputType.phone);
                if (v != null && v != phone) _update({'phone': v});
              }),
            ]),
          ),

          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('security')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              row(s.t('vf_title'), '', Icons.verified_rounded, () async {
                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const VerifyScreen()));
                _load();
              }, badge: app.isCreator ? const VerifiedMark(size: 20) : null),
              const Divider(),
              row(
                s.t('email'),
                email,
                Icons.mail_rounded,
                null,
                badge: _Badge(ok: app.emailVerified, label: s.t(app.emailVerified ? 'email_verified' : 'email_not_verified')),
              ),
              const Divider(),
              row(s.t('change_password'), '', Icons.lock_rounded, _changePassword, tint: RxColors.sky),
              row(s.t('w_pin_title'), '', Icons.pin_rounded, () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PinSetupScreen(change: true))), tint: const Color(0xFF10B981)),
              const Divider(),
              row(s.t('security_tips'), '', Icons.shield_rounded, tint: RxColors.win, () {
                Navigator.of(context).push(MaterialPageRoute(builder: (_) => const _InfoScreen(kind: 'security')));
              }),
            ]),
          ),

          const SizedBox(height: RxSpace.xl),
          Panel(
            padding: EdgeInsets.zero,
            child: row(s.t('bets_title'), '', Icons.receipt_long_rounded, tint: RxColors.gold, () {
              Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BetsScreen()));
            }),
          ),

          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('support_title')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              row(s.t('callback_title'), '', Icons.support_agent_rounded, tint: RxColors.win, () {
                Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SupportScreen()));
              }),
            ]),
          ),

          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('settings')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              row(s.t('fair_title'), '', Icons.balance_rounded, tint: RxColors.gold, () {
                Navigator.of(context).push(MaterialPageRoute(builder: (_) => const _InfoScreen(kind: 'fair')));
              }),
              const Divider(),
              SwitchListTile(
                key: const ValueKey('night'),
                contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
                secondary: Icon(app.night ? Icons.dark_mode_rounded : Icons.light_mode_rounded, color: RxColors.gold),
                title: Text(s.t('night'), style: RxText.body(14.5, weight: FontWeight.w700)),
                subtitle: Text(s.t(app.night ? 'night_on' : 'night_off'), style: RxText.body(12.5, color: RxColors.muted)),
                value: app.night,
                activeTrackColor: RxColors.flare,
                onChanged: app.setNight,
              ),
              const Divider(),
              SwitchListTile(
                key: const ValueKey('arena_alerts'),
                contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
                secondary: Icon(app.arenaAlerts ? Icons.notifications_active_rounded : Icons.notifications_off_rounded, color: RxColors.gold),
                title: Text(s.t('ar_alerts'), style: RxText.body(14.5, weight: FontWeight.w700)),
                subtitle: Text(s.t('ar_alerts_sub'), style: RxText.body(12.5, color: RxColors.muted)),
                value: app.arenaAlerts,
                activeTrackColor: RxColors.flare,
                onChanged: app.setArenaAlerts,
              ),
              const Divider(),
              ListTile(
                title: Text(s.t('language'), style: RxText.body(14, weight: FontWeight.w600)),
                trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                  for (final l in const [('ar', 'العربية'), ('en', 'English')])
                    Padding(
                      padding: const EdgeInsetsDirectional.only(start: 6),
                      child: GestureDetector(
                        onTap: () => app.setLang(l.$1),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                          decoration: BoxDecoration(
                            color: app.lang == l.$1 ? RxColors.bone : RxColors.surface2,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(l.$2, style: RxText.body(13, color: app.lang == l.$1 ? RxColors.ink : RxColors.bone, weight: FontWeight.w600)),
                        ),
                      ),
                    ),
                ]),
              ),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          if (canUpdate && RxConfig.build > 0) ...[
            Panel(
              padding: EdgeInsets.zero,
              child: ListTile(
                key: const ValueKey('up_check'),
                onTap: () async {
                  try {
                    final had = await Updater.look(context, now: true);
                    if (!had && context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('up_latest'))));
                  } catch (e) {
                    if (context.mounted) showError(context, e);
                  }
                },
                title: Text(s.t('up_check'), style: RxText.body(15, weight: FontWeight.w800)),
                trailing: Text('0.2.${RxConfig.build - 10000}', style: RxText.mono(13, color: RxColors.muted)),
              ),
            ),
            const SizedBox(height: RxSpace.l),
          ],
          // sign out: a red row, like the rest of the settings
          Panel(
            padding: EdgeInsets.zero,
            child: ListTile(
              onTap: () async {
                await app.signOut();
                if (context.mounted) {
                  Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const SplashScreen()), (_) => false);
                }
              },
              title: Text(s.t('sign_out'), style: RxText.body(15, color: const Color(0xFFFF5A4F), weight: FontWeight.w800)),
            ),
          ),
        ]),
      ),
    );
  }
}

class _Fig extends StatelessWidget {
  const _Fig({required this.value, required this.label, this.color});
  final String value;
  final String label;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(children: [
        Text(value, style: RxText.score(22, color: color)),
        const SizedBox(height: 4),
        Text(label, style: RxText.body(11.5, color: RxColors.muted, weight: FontWeight.w700)),
      ]),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge({required this.ok, required this.label});
  final bool ok;
  final String label;
  @override
  Widget build(BuildContext context) {
    final c = ok ? RxColors.win : RxColors.gold;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(4), border: Border.all(color: fade(c, 0.6))),
      child: Text(label, style: RxText.body(11, color: c, weight: FontWeight.w700)),
    );
  }
}

/// Grid of the drawn avatars from the content server.
class _AvatarSheet extends StatelessWidget {
  const _AvatarSheet({required this.current, required this.avatars});
  final String current;
  final List<Map<String, dynamic>> avatars;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(RxSpace.xl),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(s.t('choose_avatar'), style: RxText.display(22)),
          const SizedBox(height: 4),
          Text(s.t('choose_avatar_sub'), style: RxText.body(13, color: RxColors.muted)),
          const SizedBox(height: RxSpace.l),
          GridView.count(
            crossAxisCount: 4,
            shrinkWrap: true,
            mainAxisSpacing: 12,
            crossAxisSpacing: 12,
            physics: const NeverScrollableScrollPhysics(),
            children: [
              for (final a in avatars)
                GestureDetector(
                  onTap: () => Navigator.pop(context, a['id'] as String),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 150),
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: a['id'] == current ? RxColors.flare : Colors.transparent, width: 3),
                    ),
                    child: ClipOval(child: NetImage((a['image'] ?? '') as String)),
                  ),
                ),
            ],
          ),
        ]),
      ),
    );
  }
}

/// Change password: a code goes to the account's email, then the new password.
class _PasswordSheet extends StatefulWidget {
  const _PasswordSheet();
  @override
  State<_PasswordSheet> createState() => _PasswordSheetState();
}

class _PasswordSheetState extends State<_PasswordSheet> {
  final _code = TextEditingController();
  final _pass = TextEditingController();
  final _pass2 = TextEditingController();
  bool _sent = false;
  bool _busy = false;

  @override
  void dispose() {
    _code.dispose();
    _pass.dispose();
    _pass2.dispose();
    super.dispose();
  }

  String get _email => (AppScope.read(context).profile?['email'] ?? '') as String;

  Future<void> _send() async {
    setState(() => _busy = true);
    try {
      final dev = await AppScope.read(context).requestPasswordReset(_email);
      if (!mounted) return;
      setState(() {
        _sent = true;
        if (dev != null && dev.isNotEmpty) _code.text = dev;
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _save() async {
    final s = context.s;
    if (!isStrongPassword(_pass.text)) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('e_weak_password'))));
      return;
    }
    if (_pass.text != _pass2.text) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('e_password_match'))));
      return;
    }
    setState(() => _busy = true);
    try {
      await AppScope.read(context).confirmPasswordReset(_email, _code.text, _pass.text);
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Padding(
      padding: EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.xl, RxSpace.xl, RxSpace.xl + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(s.t('change_password'), style: RxText.display(22)),
          const SizedBox(height: 6),
          Text(_sent ? s.t('code_sent_to') : s.t('change_password_how'), style: RxText.body(13, color: RxColors.muted)),
          const SizedBox(height: 4),
          Directionality(textDirection: TextDirection.ltr, child: Text(_email, style: RxText.mono(13))),
          const SizedBox(height: RxSpace.l),
          if (!_sent)
            RxButton(label: s.t('send_code'), loading: _busy, onPressed: _send)
          else ...[
            AuthField(label: s.t('code'), controller: _code, keyboard: TextInputType.number),
            const SizedBox(height: RxSpace.m),
            PasswordField(label: s.t('new_password'), controller: _pass, newPassword: true, onChanged: (_) => setState(() {})),
            StrengthMeter(_pass.text),
            const SizedBox(height: RxSpace.m),
            PasswordField(label: s.t('confirm_password'), controller: _pass2, newPassword: true),
            const SizedBox(height: RxSpace.l),
            RxButton(label: s.t('save'), loading: _busy, onPressed: _save),
          ],
        ]),
      ),
    );
  }
}

/// Plain pages from the account screen: how fairness works, and security advice.
class _InfoScreen extends StatelessWidget {
  const _InfoScreen({required this.kind});
  final String kind;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final fair = kind == 'fair';
    final items = fair
        ? [s.t('fair_3'), s.t('fair_2'), s.t('fair_1'), s.t('fair_4'), s.t('fair_5')]
        : [s.t('sec_1'), s.t('sec_2'), s.t('sec_3'), s.t('sec_4')];
    return Scaffold(
      appBar: AppBar(title: Text(s.t(fair ? 'fair_title' : 'security_tips'))),
      body: ListView(padding: const EdgeInsets.all(RxSpace.l), children: [
        Panel(
          child: Column(children: [
            for (var i = 0; i < items.length; i++) ...[
              if (i > 0) const Divider(height: 26),
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(width: 28, child: Text('${i + 1}', style: RxText.score(22, color: RxColors.flare))),
                const SizedBox(width: 8),
                Expanded(child: Text(items[i], style: RxText.body(15))),
              ]),
            ],
          ]),
        ),
      ]),
    );
  }
}
