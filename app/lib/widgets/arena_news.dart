import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart' show callSays;
import 'common.dart';
import 'look.dart';

/// News of the arena on top of whatever page is open: someone put up a horse call or wants a
/// game. A new one takes the place of the one before; a game table is never disturbed.
class ArenaNews {
  static OverlayEntry? _shown;
  static Timer? _timer;

  static void hide() {
    _timer?.cancel();
    _shown?.remove();
    _shown = null;
  }

  static void show(BuildContext context, Map<String, dynamic> c, VoidCallback onOpen) {
    if (GameOrientation.playing) return;
    final over = Overlay.maybeOf(context, rootOverlay: true);
    if (over == null) return;
    hide();
    HapticFeedback.mediumImpact();
    _shown = OverlayEntry(
      builder: (_) => ArenaNewsBar(
        news: c,
        onOpen: () {
          hide();
          onOpen();
        },
        onClose: hide,
      ),
    );
    over.insert(_shown!);
    _timer = Timer(const Duration(seconds: 7), hide);
  }
}

class ArenaNewsBar extends StatelessWidget {
  const ArenaNewsBar({super.key, required this.news, required this.onOpen, required this.onClose});
  final Map<String, dynamic> news;
  final VoidCallback onOpen, onClose;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final race = news['kind'] == 'race';
    final stake = (news['stake'] as num? ?? 0).toInt();
    final still = MediaQuery.of(context).disableAnimations;
    return Positioned(
      top: MediaQuery.of(context).padding.top + 8,
      left: 10,
      right: 10,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: still ? 0 : -1, end: 0),
        duration: const Duration(milliseconds: 260),
        curve: Curves.easeOutCubic,
        builder: (_, v, child) => Transform.translate(offset: Offset(0, v * 120), child: child),
        child: Dismissible(
          key: const ValueKey('arena_news'),
          direction: DismissDirection.up,
          onDismissed: (_) => onClose(),
          child: Material(
            color: RxColors.surface2,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: BorderSide(color: RxColors.line)),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: onOpen,
              child: Padding(
                padding: const EdgeInsets.all(11),
                child: Row(children: [
                  if (race)
                    Container(
                      width: 46,
                      height: 46,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: const Color(0xFF1B5A3A), borderRadius: BorderRadius.circular(13)),
                      child: Text('${news['n']}', style: RxText.mono(21, color: Colors.white)),
                    )
                  else
                    GameGlyph('${news['game']}', size: 46),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                      Text(
                        race ? '${news['from']}: ${news['h']}' : '${news['from']} ${s.t('ar_wants')} ${gameLabel(context, '${news['game']}')}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: RxText.body(14.5, weight: FontWeight.w800),
                      ),
                      Text(
                        race ? '${callSays(s, news['bet'] == 'win', news['yes'] == true)}  ·  ${(news['price'] as num).toStringAsFixed(2)}' : (stake == 0 ? s.t('bets_free') : '${s.t('entry')} ${fmtIqd(stake)}'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: RxText.body(13, color: RxColors.muted, weight: FontWeight.w600),
                      ),
                    ]),
                  ),
                  const SizedBox(width: 9),
                  Container(
                    height: 40,
                    padding: const EdgeInsets.symmetric(horizontal: 18),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(13)),
                    child: Text(s.t('ar_see'), style: RxText.body(14.5, color: Colors.white, weight: FontWeight.w900)),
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
