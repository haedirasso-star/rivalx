import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/theme.dart';

/// Each game has its own colours: the ground of its page, and its main button.
class GameLook {
  const GameLook(this.ground, this.card, this.accent, this.ink);
  final Color ground, card, accent, ink;

  static const _all = {
    'domino': GameLook(Color(0xFF0B2B5C), Color(0xFF0F3A78), Color(0xFFFFC24A), Color(0xFF2A1700)),
    'discs3': GameLook(Color(0xFF2B180D), Color(0xFF4A2A17), Color(0xFFF1D9A6), Color(0xFF2B1A08)),
    'tawla': GameLook(Color(0xFF40200F), Color(0xFF5A3018), Color(0xFFF3D9AE), Color(0xFF33190A)),
    'cards51': GameLook(Color(0xFF0C2C42), Color(0xFF12405E), Color(0xFFFFC24A), Color(0xFF2A1700)),
    'pubgm': GameLook(Color(0xFF2C1E15), Color(0xFF4A3322), Color(0xFFFFB13B), Color(0xFF2A1700)),
    'cs2': GameLook(Color(0xFF5E2D03), Color(0xFF7A3D06), Color(0xFFFFB347), Color(0xFF2A1500)),
    'efootball': GameLook(Color(0xFF230B4A), Color(0xFF3A1470), Color(0xFF3CE0E6), Color(0xFF07262B)),
  };
  static const _other = GameLook(RxColors.ink, RxColors.surface, RxColors.flare, Colors.white);
  static GameLook of(String id) => _all[id] ?? _other;
}

/// Anything tapped presses in a little under the finger.
class Tap extends StatefulWidget {
  const Tap({super.key, required this.child, this.onTap, this.label});
  final Widget child;
  final VoidCallback? onTap;
  final String? label;
  @override
  State<Tap> createState() => _TapState();
}

class _TapState extends State<Tap> {
  bool _down = false;
  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: widget.label,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapDown: widget.onTap == null ? null : (_) => setState(() => _down = true),
          onTapCancel: () => setState(() => _down = false),
          onTapUp: (_) => setState(() => _down = false),
          onTap: widget.onTap == null
              ? null
              : () {
                  HapticFeedback.selectionClick();
                  widget.onTap!();
                },
          child: AnimatedScale(scale: _down ? 0.96 : 1, duration: const Duration(milliseconds: 110), curve: Curves.easeOut, child: widget.child),
        ),
      );
}

/// A plain solid button in any colour (each game uses its own).
class SolidButton extends StatelessWidget {
  const SolidButton({super.key, required this.label, required this.onTap, this.color = RxColors.flare, this.ink = Colors.white, this.height = 56, this.loading = false, this.outlined = false, this.fontSize = 17});
  final String label;
  final VoidCallback? onTap;
  final Color color, ink;
  final double height, fontSize;
  final bool loading, outlined;

  @override
  Widget build(BuildContext context) => Tap(
        onTap: loading ? null : onTap,
        child: Opacity(
          opacity: onTap == null ? 0.5 : 1,
          child: Container(
            height: height,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: outlined ? const Color(0x1AFFFFFF) : color,
              borderRadius: BorderRadius.circular(height * 0.33),
              border: outlined ? Border.all(color: const Color(0x55FFFFFF), width: 1.4) : null,
            ),
            child: loading
                ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: outlined ? RxColors.bone : ink))
                : FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1, style: RxText.body(fontSize, color: outlined ? RxColors.bone : ink, weight: FontWeight.w900))),
          ),
        ),
      );
}

/// A choice among a few: filled with cream when chosen.
class PickChip extends StatelessWidget {
  const PickChip({super.key, required this.label, required this.active, required this.onTap, this.expand = false});
  final String label;
  final bool active, expand;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Tap(
        onTap: onTap,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          height: 46,
          padding: EdgeInsets.symmetric(horizontal: expand ? 4 : 16),
          decoration: BoxDecoration(
            color: active ? RxColors.bone : const Color(0x17FFFFFF),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: active ? RxColors.bone : const Color(0x3DFFFFFF), width: 1.4),
          ),
          child: Center(
            widthFactor: expand ? null : 1,
            child: FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1, style: RxText.body(14, color: active ? RxColors.ink : RxColors.bone, weight: FontWeight.w800))),
          ),
        ),
      );
}
