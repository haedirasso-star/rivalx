import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/theme.dart';
import '../widgets/dice3d.dart';

// The dice game's table, as drawn: a square walnut table with green felt (rendered in Blender,
// tool/render_dice_assets.py), a carved rail along the left edge holding the three discs, and
// the dice rolling on the felt. Kept free of the app's network code, so the browser preview
// (lib/preview/discs_preview.dart) shows exactly this table.

/// Where everything sits on the board (a tall table, width : height = 1 : 1.4, like a phone),
/// as fractions of its width and height: the same numbers as the Blender scene that drew
/// board.jpg (tool/render_dice_assets.py).
class DiscsGeom {
  DiscsGeom(this.side);
  final double side; // the width
  static const aspect = 1.4;
  double get height => side * aspect;

  // the rail: left, right (of the width), top, bottom (of the height)
  Rect get rail => Rect.fromLTRB(0.095 * side, 0.075 * height, 0.235 * side, 0.925 * height);
  double get disc => side * 0.094;

  /// The felt where the dice roll.
  Rect get play => Rect.fromLTRB(side * 0.28, height * 0.075, side * 0.905, height * 0.925);

  /// Dice size.
  double get die => side * 0.066;

  /// A disc's centre: in the middle third of the rail, or at its owner's end
  /// (owner 1, the opponent, at the top; owner 0, me, at the bottom).
  Offset discAt(int owner, int i, int n) {
    final r = rail;
    final step = disc * 0.97;
    final third = r.height / 3;
    if (owner == -1) return Offset(r.center.dx, r.center.dy + (i - (n - 1) / 2) * step);
    if (owner == 0) return Offset(r.center.dx, r.bottom - third / 2 + (i - (n - 1) / 2) * step);
    return Offset(r.center.dx, r.top + third / 2 + (i - (n - 1) / 2) * step);
  }

  /// Where a player's dice leave from: the middle of their edge of the felt.
  Offset throwStart(bool mine) => Offset(play.center.dx + side * 0.05, mine ? play.bottom - side * 0.05 : play.top + side * 0.05);
  Offset throwAim(bool mine) => Offset(play.center.dx - side * 0.02, mine ? play.top + play.height * 0.42 : play.top + play.height * 0.58);
}

/// The square table with the discs, the dice and the last result.
class DiscsBoard extends StatelessWidget {
  const DiscsBoard({
    super.key,
    required this.side,
    required this.owners,
    this.plan,
    this.onImpact,
    this.result,
    this.resultSeat = 0,
    this.resultColor = Colors.white,
    this.resultName = '',
    this.resultKey = '',
  });

  final double side;
  final List<int> owners; // each disc: -1 middle, 0 mine, 1 the opponent's
  final DiceThrowPlan? plan;
  final VoidCallback? onImpact;
  final String? result;
  final int resultSeat;
  final Color resultColor;
  final String resultName;
  final String resultKey;

  @override
  Widget build(BuildContext context) {
    final g = DiscsGeom(side);
    final children = <Widget>[
      Positioned.fill(
        child: RepaintBoundary(
          child: DecoratedBox(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(side * 0.012),
            boxShadow: [BoxShadow(color: const Color(0xCC000000), blurRadius: side * 0.06, offset: Offset(0, side * 0.025))],
          ),
          child: Image.asset('assets/discs/board.jpg', fit: BoxFit.fill, filterQuality: FilterQuality.medium, gaplessPlayback: true),
        ),
        ),
      ),
    ];
    for (var d = 0; d < 3; d++) {
      final o = owners[d];
      final same = [for (var k = 0; k < 3; k++) if (owners[k] == o) k];
      final c = g.discAt(o, same.indexOf(d), same.length);
      children.add(AnimatedPositioned(
        key: ValueKey('disc$d'),
        duration: const Duration(milliseconds: 750),
        curve: Curves.easeInOutCubic,
        left: c.dx - g.disc / 2,
        top: c.dy - g.disc / 2,
        child: DiscPiece(size: g.disc),
      ));
    }
    if (plan != null) {
      children.add(Positioned.fill(child: DiceThrowView(plan: plan!, camera: g.height * 3, onImpact: onImpact)));
    }
    if (result != null) {
      final top = resultSeat == 0 ? g.play.top + g.play.height * 0.64 : g.play.top + g.play.height * 0.22;
      children.add(Positioned(
        left: g.play.left,
        right: side - g.play.right,
        top: top,
        child: Center(
          child: TweenAnimationBuilder<double>(
            key: ValueKey(resultKey),
            tween: Tween(begin: 0, end: 1),
            duration: const Duration(milliseconds: 420),
            curve: Curves.easeOutBack,
            builder: (_, t, ch) => Opacity(opacity: t.clamp(0.0, 1.0), child: Transform.translate(offset: Offset(0, (1 - t) * 18), child: Transform.scale(scale: 0.7 + 0.3 * t, child: ch))),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xD9100A05),
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: resultColor.withAlpha(170), width: 1.4),
                boxShadow: [BoxShadow(color: resultColor.withAlpha(70), blurRadius: 18)],
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (resultName.isNotEmpty) Text(resultName, style: RxTextDark.body(14, color: const Color(0xCCFFFFFF), weight: FontWeight.w800)),
                if (resultName.isNotEmpty) const SizedBox(width: 8),
                Flexible(child: Text(result!, textAlign: TextAlign.center, style: RxTextDark.display(result!.length > 12 ? 17 : 22, color: resultColor))),
              ]),
            ),
          ),
        ),
      ));
    }
    return SizedBox(width: side, height: g.height, child: Stack(clipBehavior: Clip.none, children: children));
  }
}

/// One disc: ivory with turned rings and a brass rim (rendered), with a soft shadow on the rail.
class DiscPiece extends StatelessWidget {
  const DiscPiece({super.key, required this.size});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: [BoxShadow(color: const Color(0x99000000), blurRadius: size * 0.16, offset: Offset(size * 0.04, size * 0.08))]),
        child: Image.asset('assets/discs/disc.png', filterQuality: FilterQuality.medium),
      );
}

/// The big brass "throw" button: glows when it is your turn and sinks in when pressed.
class ThrowButton extends StatefulWidget {
  const ThrowButton({super.key, required this.label, required this.enabled, required this.onPressed, this.busy = false});
  final String label;
  final bool enabled, busy;
  final VoidCallback onPressed;
  @override
  State<ThrowButton> createState() => _ThrowButtonState();
}

class _ThrowButtonState extends State<ThrowButton> with SingleTickerProviderStateMixin {
  late final AnimationController _glow = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));
  bool _down = false;

  // glows only when it can be pressed
  void _sync() {
    if (widget.enabled == _glow.isAnimating) return;
    widget.enabled ? _glow.repeat(reverse: true) : _glow.value = 0;
  }

  @override
  void initState() {
    super.initState();
    _sync();
  }

  @override
  void didUpdateWidget(ThrowButton old) {
    super.didUpdateWidget(old);
    _sync();
  }

  @override
  void dispose() {
    _glow.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final on = widget.enabled;
    return GestureDetector(
      key: const ValueKey('my_throw'),
      onTapDown: on ? (_) => setState(() => _down = true) : null,
      onTapCancel: () => setState(() => _down = false),
      onTapUp: on
          ? (_) {
              setState(() => _down = false);
              HapticFeedback.mediumImpact();
              widget.onPressed();
            }
          : null,
      child: AnimatedBuilder(
        animation: _glow,
        builder: (context, _) {
          final g = on ? 0.35 + 0.65 * _glow.value : 0.0;
          return AnimatedScale(
            scale: _down ? 0.95 : 1,
            duration: const Duration(milliseconds: 90),
            child: Container(
              height: 62,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(31),
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: on ? const [Color(0xFFFFE9A8), Color(0xFFE0AE45), Color(0xFF9C6B1C)] : const [Color(0xFF6E6656), Color(0xFF4A4337), Color(0xFF2E2921)],
                  stops: const [0, .45, 1],
                ),
                border: Border.all(color: on ? const Color(0xFFFFF2C9) : const Color(0x33FFFFFF), width: 1.2),
                boxShadow: [
                  BoxShadow(color: const Color(0xAA000000), blurRadius: _down ? 4 : 10, offset: Offset(0, _down ? 2 : 6)),
                  if (on) BoxShadow(color: const Color(0xFFF5C451).withValues(alpha: .45 * g), blurRadius: 26, spreadRadius: 2),
                ],
              ),
              alignment: Alignment.center,
              child: widget.busy
                  ? const SizedBox(width: 26, height: 26, child: CircularProgressIndicator(strokeWidth: 3, color: Color(0xFF3A2408)))
                  : Text(widget.label, style: RxTextDark.display(24, color: on ? const Color(0xFF2B1A05) : const Color(0x88FFFFFF))),
            ),
          );
        },
      ),
    );
  }
}
