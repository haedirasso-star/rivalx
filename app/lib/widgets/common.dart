import 'dart:ui' show ImageFilter;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/remote.dart';
import '../core/theme.dart';
import 'guest_gate.dart';

/// Main action button: a warm gradient that presses in under the finger.
class RxButton extends StatefulWidget {
  const RxButton({super.key, required this.label, this.onPressed, this.loading = false, this.secondary = false, this.icon});

  final String label;
  final VoidCallback? onPressed;
  final bool loading;
  final bool secondary;
  final IconData? icon;

  @override
  State<RxButton> createState() => _RxButtonState();
}

class _RxButtonState extends State<RxButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null && !widget.loading;
    final fg = widget.secondary ? RxColors.bone : Colors.white;
    return Opacity(
      opacity: enabled ? 1 : 0.5,
      child: GestureDetector(
        onTapDown: enabled ? (_) => setState(() => _down = true) : null,
        onTapCancel: () => setState(() => _down = false),
        onTapUp: enabled ? (_) => setState(() => _down = false) : null,
        onTap: enabled
            ? () {
                HapticFeedback.lightImpact();
                widget.onPressed!();
              }
            : null,
        child: AnimatedScale(
          scale: _down ? 0.97 : 1,
          duration: const Duration(milliseconds: 90),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(18),
            child: BackdropFilter(
              filter: widget.secondary ? ImageFilter.blur(sigmaX: 16, sigmaY: 16) : ImageFilter.blur(),
              child: Container(
                height: 56,
                decoration: BoxDecoration(
                  gradient: widget.secondary
                      ? const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x26FFFFFF), Color(0x0DFFFFFF)])
                      : const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFF6A3D), Color(0xFFFF3D1F), Color(0xFFE0280E)]),
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: widget.secondary ? const Color(0x33FFFFFF) : const Color(0x55FFFFFF), width: 1),
                  boxShadow: widget.secondary ? null : [BoxShadow(color: RxColors.flare.withAlpha(_down ? 40 : 100), blurRadius: 22, offset: const Offset(0, 10))],
                ),
                child: Stack(children: [
                  // the glass highlight across the top half
                  Positioned(
                    left: 1,
                    right: 1,
                    top: 1,
                    height: 26,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        borderRadius: const BorderRadius.vertical(top: Radius.circular(17), bottom: Radius.circular(10)),
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [Colors.white.withAlpha(widget.secondary ? 30 : 70), Colors.white.withAlpha(0)],
                        ),
                      ),
                    ),
                  ),
                  Center(
                    child: widget.loading
                        ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: fg))
                        : Row(mainAxisSize: MainAxisSize.min, children: [
                            Flexible(child: Text(widget.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(16, color: fg, weight: FontWeight.w800))),
                          ]),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Thousands with commas: 25000 -> 25,000.
String fmtIqd(int n) {
  final t = n.abs().toString();
  final b = StringBuffer();
  for (var i = 0; i < t.length; i++) {
    if (i > 0 && (t.length - i) % 3 == 0) b.write(',');
    b.write(t[i]);
  }
  return (n < 0 ? '-' : '') + b.toString();
}

/// An amount in Iraqi dinars: "25,000 د.ع".
class CoinAmount extends StatelessWidget {
  const CoinAmount(this.amount, {super.key, this.size = 15, this.color = RxColors.bone, this.signed = false});
  final int amount;
  final double size;
  final Color color;
  final bool signed;

  @override
  Widget build(BuildContext context) {
    final text = (signed && amount > 0 ? '+' : '') + fmtIqd(amount);
    final unit = Strings.of(context).t('iqd_short');
    return Directionality(
      textDirection: TextDirection.ltr,
      child: Row(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
        Text(text, style: RxText.mono(size, color: color)),
        SizedBox(width: size * 0.28),
        Text(unit, style: RxText.body(size * 0.72, color: const Color(0xFFF2B93B), weight: FontWeight.w800)),
      ]),
    );
  }
}

/// The dinar mark: a small gold disc with "د.ع" (or IQD).
class CoinMark extends StatelessWidget {
  const CoinMark({super.key, this.size = 14});
  final double size;
  @override
  Widget build(BuildContext context) {
    final ar = Strings.of(context).isAr;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: const RadialGradient(center: Alignment(-0.35, -0.4), colors: [Color(0xFFFFF1B8), Color(0xFFF2B93B), Color(0xFFB9781A)], stops: [0, .55, 1]),
        boxShadow: [BoxShadow(color: const Color(0x66E9A92C), blurRadius: size * 0.4)],
      ),
      alignment: Alignment.center,
      child: FittedBox(
        child: Padding(
          padding: EdgeInsets.all(size * 0.16),
          child: Text(ar ? 'ع' : 'IQD', style: TextStyle(fontSize: size * 0.5, fontWeight: FontWeight.w900, color: const Color(0xFF6B4508), height: 1)),
        ),
      ),
    );
  }
}

/// Section title with an optional action on the side.
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: RxSpace.m, top: 2),
      child: Row(children: [
        Expanded(child: Text(text, style: RxText.display(19))),
        if (trailing != null) trailing!,
      ]),
    );
  }
}

/// Card surface: rounded, lifted with a soft shadow, a faint light on the top edge.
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
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: accent != null ? fade(accent!, 0.7) : RxColors.line),
      ),
      child: Material(type: MaterialType.transparency, child: child),
    );
    if (onTap == null) return box;
    return _Pressable(onTap: onTap!, child: box);
  }
}

/// Shrinks a little under the finger, like a physical card.
class _Pressable extends StatefulWidget {
  const _Pressable({required this.onTap, required this.child});
  final VoidCallback onTap;
  final Widget child;
  @override
  State<_Pressable> createState() => _PressableState();
}

class _PressableState extends State<_Pressable> {
  bool _down = false;
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: (_) => setState(() => _down = true),
      onTapCancel: () => setState(() => _down = false),
      onTapUp: (_) => setState(() => _down = false),
      onTap: () {
        HapticFeedback.selectionClick();
        widget.onTap();
      },
      child: AnimatedScale(scale: _down ? 0.98 : 1, duration: const Duration(milliseconds: 90), child: widget.child),
    );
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
            : Image.network(RemoteConfig.mediaUrl(url), fit: BoxFit.cover, errorBuilder: (_, __, ___) => letters, loadingBuilder: (_, child, p) => p == null ? child : letters),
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
    // a visitor tapped something that needs an account
    if (AppScope.read(context).isGuest && (m.contains('verify your email') || m.contains('sign in required') || m.contains('signed out'))) {
      askToSignIn(context);
      return;
    }
    final min = RegExp(r'min_stake:(\d+)').firstMatch(m);
    if (min != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${s.t('min_stake')} ${fmtIqd(int.parse(min.group(1)!))} ${s.t('iqd_short')}')));
      return;
    }
    // play-through not done yet: say how much is left
    final pt = RegExp(r'pt_need:(\d+)').firstMatch(m);
    if (pt != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${s.t('pt_need')} ${fmtIqd(int.parse(pt.group(1)!))}')));
      return;
    }
    final bm = RegExp(r'bot_max:(\d+)').firstMatch(m);
    if (bm != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${s.t('bot_max')} ${fmtIqd(int.parse(bm.group(1)!))}')));
      return;
    }
    final code = RegExp(r'(w|bot|google)_[a-z_]+').firstMatch(m)?.group(0);
    if (code != null && s.t(code) != code) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t(code))));
      return;
    }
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
    final bundled = bundledArt(info?.icon ?? '') ?? (const ['domino', 'discs3', 'tawla', 'cards51'].contains(game) ? 'assets/home/${game}_icon.jpg' : null);
    final Widget fallback = bundled != null
        ? Image.asset(bundled, width: size, height: size, fit: BoxFit.cover)
        : Container(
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
    if (url.isEmpty) return ClipRRect(borderRadius: BorderRadius.circular(size * 0.27), child: fallback);
    return ClipRRect(
      borderRadius: BorderRadius.circular(size * 0.27),
      child: Image.network(
        RemoteConfig.mediaUrl(url),
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (_, __, ___) => fallback,
        loadingBuilder: (_, child, progress) => progress == null ? child : fallback,
      ),
    );
  }
}

/// The built-in games' pictures also come with the app, so they show at once and without
/// internet; the one online (the owner may have changed it) takes over when it arrives.
String? bundledArt(String url) {
  final m = RegExp(r'content/games/(domino|discs3|tawla|cards51)/(icon|background)\.').firstMatch(url);
  return m == null ? null : 'assets/home/${m.group(1)}_${m.group(2)}.jpg';
}

/// A network picture that fades in over the dark surface and never shows a broken image.
class NetImage extends StatelessWidget {
  const NetImage(this.url, {super.key, this.fit = BoxFit.cover});
  final String url;
  final BoxFit fit;
  @override
  Widget build(BuildContext context) {
    final art = bundledArt(url);
    final Widget empty = art != null ? Image.asset(art, fit: fit) : const ColoredBox(color: RxColors.surface2);
    if (url.isEmpty) return empty;
    return Image.network(
      RemoteConfig.mediaUrl(url),
      fit: fit,
      errorBuilder: (_, __, ___) => empty,
      frameBuilder: (_, child, frame, sync) => sync
          ? child
          : AnimatedOpacity(opacity: frame == null ? 0 : 1, duration: const Duration(milliseconds: 280), child: frame == null ? empty : child),
    );
  }
}


/// The living background behind the main screens: soft lights drifting in the dark, so glass
/// cards and buttons have something to show through.
class AuroraBackground extends StatefulWidget {
  const AuroraBackground({super.key});
  @override
  State<AuroraBackground> createState() => _AuroraBackgroundState();
}

class _AuroraBackgroundState extends State<AuroraBackground> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(seconds: 24))..repeat();
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(
        child: AnimatedBuilder(
          animation: _a,
          builder: (_, __) => CustomPaint(painter: _AuroraPainter(_a.value), size: Size.infinite),
        ),
      );
}

class _AuroraPainter extends CustomPainter {
  _AuroraPainter(this.t);
  final double t;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = RxColors.ink);
    final w = size.width, h = size.height;
    final a = t * 2 * 3.14159265;
    void blob(Offset c, double r, Color color) {
      canvas.drawCircle(c, r, Paint()
        ..shader = RadialGradient(colors: [color, color.withAlpha(0)]).createShader(Rect.fromCircle(center: c, radius: r)));
    }
    blob(Offset(w * (0.15 + 0.12 * _s(a)), h * (0.12 + 0.05 * _c(a))), w * 0.75, const Color(0x40FF4A1C));
    blob(Offset(w * (0.9 - 0.1 * _c(a * 0.7)), h * (0.35 + 0.08 * _s(a * 0.7))), w * 0.7, const Color(0x335B5BFF));
    blob(Offset(w * (0.4 + 0.15 * _s(a * 1.3)), h * (0.85 - 0.06 * _c(a))), w * 0.8, const Color(0x2900C2A8));
  }

  static double _s(double x) => _sin(x);
  static double _c(double x) => _sin(x + 1.5707963);
  static double _sin(double x) {
    // a smooth periodic wave without importing dart:math here
    x = x % 6.2831853;
    final y = x < 3.14159265 ? x : x - 3.14159265;
    final v = 16 * y * (3.14159265 - y) / (49.348022 - 4 * y * (3.14159265 - y));
    return x < 3.14159265 ? v : -v;
  }

  @override
  bool shouldRepaint(_AuroraPainter old) => old.t != t;
}


/// The verified mark next to a name (blue circle, white tick), like TikTok's.
class VerifiedMark extends StatelessWidget {
  const VerifiedMark({super.key, this.size = 16});
  final double size;
  @override
  Widget build(BuildContext context) => SizedBox(width: size, height: size, child: CustomPaint(painter: _VerifiedPainter()));
}

class _VerifiedPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final r = size.width / 2;
    final c = Offset(r, r);
    canvas.drawCircle(c, r, Paint()..color = const Color(0xFF20D5EC));
    canvas.drawCircle(c, r * 0.94, Paint()..color = const Color(0xFF1DA1F2));
    final path = Path()
      ..moveTo(size.width * 0.28, size.height * 0.52)
      ..lineTo(size.width * 0.44, size.height * 0.67)
      ..lineTo(size.width * 0.73, size.height * 0.36);
    canvas.drawPath(
        path,
        Paint()
          ..color = Colors.white
          ..style = PaintingStyle.stroke
          ..strokeWidth = size.width * 0.12
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round);
  }

  @override
  bool shouldRepaint(_VerifiedPainter old) => false;
}

/// What is still to be played before the player may withdraw or send (play-through 1.1x).
class PlayThroughCard extends StatelessWidget {
  const PlayThroughCard({super.key, required this.info});
  final Map? info;
  @override
  Widget build(BuildContext context) {
    final need = ((info?['need'] ?? 0) as num).toInt();
    if (need <= 0) return const SizedBox.shrink();
    final total = ((info?['total'] ?? need) as num).toInt();
    final done = total <= 0 ? 0.0 : ((total - need) / total).clamp(0.0, 1.0);
    final s = context.s;
    return Container(
      margin: const EdgeInsets.only(top: RxSpace.l),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), color: const Color(0x14F6C453), border: Border.all(color: const Color(0x66F6C453))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          const Icon(Icons.lock_clock_rounded, color: RxColors.gold, size: 20),
          const SizedBox(width: 8),
          Expanded(child: Text(s.t('pt_need'), style: RxText.body(13, weight: FontWeight.w800))),
          CoinAmount(need, size: 15, color: RxColors.gold),
        ]),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: LinearProgressIndicator(value: done, minHeight: 7, backgroundColor: const Color(0x22FFFFFF), color: RxColors.gold),
        ),
        const SizedBox(height: 8),
        Text(s.t('pt_note'), style: RxText.body(11.5, color: RxColors.muted)),
      ]),
    );
  }
}

/// Every game table is played sideways, full screen. Counts open tables so that going from one
/// game straight into the next (play again) never flips the phone back upright in between.
class GameOrientation {
  static int _open = 0;

  /// Full screen for a game: sideways, or upright with [portrait] (the dice game).
  static void enter({bool portrait = false}) {
    _open++;
    SystemChrome.setPreferredOrientations(portrait ? [DeviceOrientation.portraitUp] : [DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight]);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
  }

  static void leave() {
    _open = _open > 0 ? _open - 1 : 0;
    Future.delayed(const Duration(milliseconds: 350), () {
      if (_open > 0) return;
      SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
      SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    });
  }
}
