import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/theme.dart';

/// Primary action button: flat, sharp, one colour. Pressing gives a light haptic tick.
class RxButton extends StatelessWidget {
  const RxButton({super.key, required this.label, this.onPressed, this.loading = false, this.secondary = false, this.icon});

  final String label;
  final VoidCallback? onPressed;
  final bool loading;
  final bool secondary;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !loading;
    final bg = secondary ? RxColors.surface2 : RxColors.flare;
    final fg = secondary ? RxColors.bone : RxColors.ink;
    return Opacity(
      opacity: enabled ? 1 : 0.5,
      child: Material(
        color: bg,
        borderRadius: BorderRadius.circular(6),
        child: InkWell(
          borderRadius: BorderRadius.circular(6),
          onTap: enabled
              ? () {
                  HapticFeedback.lightImpact();
                  onPressed!();
                }
              : null,
          child: SizedBox(
            height: 54,
            child: Center(
              child: loading
                  ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: fg))
                  : Row(mainAxisSize: MainAxisSize.min, children: [
                      if (icon != null) ...[Icon(icon, color: fg, size: 20), const SizedBox(width: 8)],
                      Text(label, style: RxText.display(16, color: fg, weight: FontWeight.w800)),
                    ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Coin amount with the RivalX coin mark.
class CoinAmount extends StatelessWidget {
  const CoinAmount(this.amount, {super.key, this.size = 15, this.color = RxColors.bone, this.signed = false});
  final int amount;
  final double size;
  final Color color;
  final bool signed;

  @override
  Widget build(BuildContext context) {
    final text = signed && amount > 0 ? '+$amount' : '$amount';
    final code = AppScope.of(context).currency;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      CoinMark(size: size * 0.95),
      SizedBox(width: size * 0.35),
      Text(text, style: RxText.mono(size, color: color)),
      SizedBox(width: size * 0.3),
      Text(code, style: RxText.mono(size * 0.62, color: color.withAlpha(153))),
    ]);
  }
}

class CoinMark extends StatelessWidget {
  const CoinMark({super.key, this.size = 14});
  final double size;
  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: RxColors.gold, width: size * 0.14)),
      alignment: Alignment.center,
      child: Container(width: size * 0.32, height: size * 0.32, color: RxColors.gold),
    );
  }
}

/// Small uppercase-style label above a section.
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: RxSpace.m),
      child: Row(children: [
        Container(width: 3, height: 14, color: RxColors.flare),
        const SizedBox(width: 8),
        Expanded(child: Text(text, style: RxText.label(color: RxColors.bone))),
        if (trailing != null) trailing!,
      ]),
    );
  }
}

/// Flat panel used for cards. Hairline border, no shadow, no blur.
class Panel extends StatelessWidget {
  const Panel({super.key, required this.child, this.padding = const EdgeInsets.all(RxSpace.l), this.onTap, this.accent});
  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Color? accent;

  @override
  Widget build(BuildContext context) {
    final box = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: RxColors.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: accent != null ? fade(accent!, 0.6) : RxColors.line),
      ),
      child: child,
    );
    if (onTap == null) return box;
    return GestureDetector(behavior: HitTestBehavior.opaque, onTap: onTap, child: box);
  }
}

/// Initials avatar with a colour ring.
/// Player picture: one of the drawn RivalX avatars, or initials.
class Avatar extends StatelessWidget {
  const Avatar({super.key, required this.name, this.avatar = '', this.size = 44, this.ring = RxColors.line});
  final String name;
  final String avatar;
  final double size;
  final Color ring;
  @override
  Widget build(BuildContext context) {
    final initials = name.isEmpty ? '?' : name.substring(0, name.length >= 2 ? 2 : 1).toUpperCase();
    final letters = Center(child: Text(initials, style: RxText.score(size * 0.38)));
    final url = avatar.isEmpty ? '' : AppScope.of(context).avatarUrl(avatar);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: RxColors.surface2, shape: BoxShape.circle, border: Border.all(color: ring, width: 2)),
      child: ClipOval(
        child: url.isEmpty
            ? letters
            : Image.network(url, fit: BoxFit.cover, errorBuilder: (_, __, ___) => letters, loadingBuilder: (_, child, p) => p == null ? child : letters),
      ),
    );
  }
}

class TierBadge extends StatelessWidget {
  const TierBadge(this.tier, {super.key});
  final String tier;
  @override
  Widget build(BuildContext context) {
    final color = tier == 'legend'
        ? RxColors.gold
        : tier == 'diamond' || tier == 'platinum'
            ? const Color(0xFF9FD3FF)
            : tier == 'gold'
                ? RxColors.gold
                : RxColors.muted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(border: Border.all(color: fade(color, 0.7)), borderRadius: BorderRadius.circular(3)),
      child: Text(context.s.tier(tier), style: RxText.label(color: color)),
    );
  }
}

class StatusChip extends StatelessWidget {
  const StatusChip(this.status, {super.key});
  final String status;
  @override
  Widget build(BuildContext context) {
    final color = switch (status) {
      'open' => RxColors.bone,
      'live' => RxColors.flare,
      'disputed' => RxColors.gold,
      'resolved' => RxColors.win,
      _ => RxColors.muted,
    };
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(width: 6, height: 6, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
      const SizedBox(width: 6),
      Text(context.s.t('st_$status'), style: RxText.label(color: color)),
    ]);
  }
}

void showError(BuildContext context, Object error) {
  final s = context.s;
  String text = s.t('error');
  if (error is NakamaException) {
    final m = error.message;
    const known = {
      'weak_password': 'e_weak_password',
      'enter a valid email': 'e_bad_email',
      'bad_username': 'e_bad_username',
      'email_taken': 'e_email_taken',
      'captcha_failed': 'e_captcha_failed',
      'wrong email/username or password': 'e_wrong_login',
      'Invalid credentials.': 'e_wrong_login',
      'wrong code': 'e_wrong_code',
      'code expired': 'e_code_expired',
      'wait a minute': 'e_wait',
      'verify your email': 'e_verify_first',
      'Username is already in use.': 'e_username_taken',
      'username taken': 'e_username_taken',
      'bad_phone': 'e_bad_phone',
      'not enough coins': 'not_enough',
      'network': 'server_down',
      'timeout': 'server_down',
    };
    text = m;
    for (final e in known.entries) {
      if (m.contains(e.key)) {
        text = s.t(e.value);
        break;
      }
    }
  }
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
}

/// The game's name as the control panel spells it, in the app's language.
String gameLabel(BuildContext context, String id) {
  final g = AppScope.of(context).game(id);
  return g?.name(context.s.isAr) ?? context.s.gameName(id);
}

/// Game icon from the content server; a lettered mark while it loads or if it is missing.
class GameGlyph extends StatelessWidget {
  const GameGlyph(this.game, {super.key, this.size = 44});
  final String game;
  final double size;
  @override
  Widget build(BuildContext context) {
    final info = AppScope.of(context).game(game);
    final letters = (info?.name(false) ?? game).split(RegExp(r'\s+')).where((w) => w.isNotEmpty).take(2).map((w) => w[0].toUpperCase()).join();
    final fallback = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: RxColors.surface2,
        borderRadius: BorderRadius.circular(size * 0.22),
        border: Border.all(color: RxColors.line),
      ),
      alignment: Alignment.center,
      child: Text(letters, style: RxText.score(size * 0.36, color: RxColors.bone)),
    );
    final url = info?.icon ?? '';
    if (url.isEmpty) return fallback;
    return ClipRRect(
      borderRadius: BorderRadius.circular(size * 0.22),
      child: Image.network(
        url,
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (_, __, ___) => fallback,
        loadingBuilder: (_, child, progress) => progress == null ? child : fallback,
      ),
    );
  }
}

/// A network picture that fades in over the dark surface and never shows a broken image.
class NetImage extends StatelessWidget {
  const NetImage(this.url, {super.key, this.fit = BoxFit.cover});
  final String url;
  final BoxFit fit;
  @override
  Widget build(BuildContext context) {
    const empty = ColoredBox(color: RxColors.surface2);
    if (url.isEmpty) return empty;
    return Image.network(
      url,
      fit: fit,
      errorBuilder: (_, __, ___) => empty,
      frameBuilder: (_, child, frame, sync) => sync
          ? child
          : AnimatedOpacity(opacity: frame == null ? 0 : 1, duration: const Duration(milliseconds: 280), child: frame == null ? empty : child),
    );
  }
}
