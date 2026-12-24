import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:video_player/video_player.dart';

import '../core/calm.dart';
import '../core/remote.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import 'common.dart';

/// A promo video that plays by itself, muted and looping, like a feed. Falls back to the image
/// while loading or if the video cannot play.
class PromoVideo extends StatefulWidget {
  const PromoVideo({super.key, required this.url, required this.fallback, this.muted = true, this.onEnd});
  final String url;
  final String fallback;
  final bool muted;
  final VoidCallback? onEnd;
  @override
  State<PromoVideo> createState() => _PromoVideoState();
}

class _PromoVideoState extends State<PromoVideo> {
  VideoPlayerController? _c;
  bool _ready = false;
  bool _ended = false;

  @override
  void initState() {
    super.initState();
    if (widget.url.isNotEmpty) _start();
  }

  Future<void> _start() async {
    final c = VideoPlayerController.networkUrl(Uri.parse(RemoteConfig.mediaUrl(widget.url)), videoPlayerOptions: VideoPlayerOptions(mixWithOthers: true));
    _c = c;
    try {
      await c.initialize();
      await c.setVolume(widget.muted ? 0 : 1);
      await c.setLooping(widget.onEnd == null);
      if (widget.onEnd != null) c.addListener(_watchEnd);
      if (_shown) await c.play();
      if (mounted) setState(() => _ready = true);
    } catch (_) {
      // keep showing the picture
    }
  }

  bool _shown = true;

  /// Stands still while its page is covered or on another tab.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final now = TickerMode.of(context);
    if (now == _shown) return;
    _shown = now;
    now ? _c?.play() : _c?.pause();
  }

  void _watchEnd() {
    final c = _c;
    if (c == null || _ended) return;
    final v = c.value;
    if (v.isInitialized && v.duration > Duration.zero && v.position >= v.duration - const Duration(milliseconds: 150)) {
      _ended = true;
      widget.onEnd?.call();
    }
  }

  @override
  void dispose() {
    _c?.removeListener(_watchEnd);
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    return Stack(fit: StackFit.expand, children: [
      if (widget.fallback.isNotEmpty) NetImage(widget.fallback),
      if (_ready && c != null)
        FittedBox(
          fit: BoxFit.cover,
          clipBehavior: Clip.hardEdge,
          child: SizedBox(width: c.value.size.width, height: c.value.size.height, child: VideoPlayer(c)),
        ),
    ]);
  }
}

/// A picture that slowly zooms and drifts (the "Ken Burns" effect), so still art feels alive.
class DriftImage extends StatefulWidget {
  const DriftImage({super.key, this.url = '', this.seconds = 14, this.child});
  final String url;

  /// Moves this instead of the picture at [url].
  final Widget? child;
  final int seconds;
  @override
  State<DriftImage> createState() => _DriftImageState();
}

class _DriftImageState extends State<DriftImage> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: Duration(seconds: widget.seconds), value: calm ? 0.4 : 0);
  @override
  void initState() {
    super.initState();
    if (!calm) _a.repeat(reverse: true);
  }

  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ClipRect(
        child: AnimatedBuilder(
          animation: _a,
          builder: (_, ch) {
            final t = Curves.easeInOut.transform(_a.value);
            return Transform.scale(scale: 1.06 + t * 0.1, alignment: Alignment(-0.3 + t * 0.6, -0.2 + t * 0.3), child: ch);
          },
          child: widget.child ?? NetImage(widget.url),
        ),
      );
}

/// Slides and fades a section in when it first appears; [index] staggers a list.
class Reveal extends StatefulWidget {
  const Reveal({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;
  @override
  State<Reveal> createState() => _RevealState();
}

class _RevealState extends State<Reveal> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 520));
  @override
  void initState() {
    super.initState();
    Future.delayed(Duration(milliseconds: 60 + math.min(widget.index, 8) * 70), () {
      if (mounted) _a.forward();
    });
  }

  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _a,
        builder: (_, ch) {
          final t = Curves.easeOutCubic.transform(_a.value);
          return Opacity(opacity: t, child: Transform.translate(offset: Offset(0, (1 - t) * 26), child: ch));
        },
        child: widget.child,
      );
}

/// The red pulsing dot of a live match.
class LiveDot extends StatefulWidget {
  const LiveDot({super.key, this.size = 8});
  final double size;
  @override
  State<LiveDot> createState() => _LiveDotState();
}

class _LiveDotState extends State<LiveDot> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1200), value: calm ? 0.45 : 0);
  @override
  void initState() {
    super.initState();
    if (!calm) _a.repeat();
  }

  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        width: widget.size * 2.4,
        height: widget.size * 2.4,
        child: AnimatedBuilder(
          animation: _a,
          builder: (_, __) => Stack(alignment: Alignment.center, children: [
            Container(
              width: widget.size * (1 + _a.value * 1.4),
              height: widget.size * (1 + _a.value * 1.4),
              decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0xFFFF2D46).withAlpha(((1 - _a.value) * 120).round())),
            ),
            Container(width: widget.size, height: widget.size, decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xFFFF2D46))),
          ]),
        ),
      );
}

class LiveBadge extends StatelessWidget {
  const LiveBadge({super.key, this.watchers});
  final int? watchers;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.fromLTRB(4, 2, 8, 2),
        decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(8)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          const LiveDot(size: 6),
          Text('LIVE', style: RxTextDark.body(11, weight: FontWeight.w900)),
          if (watchers != null && watchers! > 0) ...[
            const SizedBox(width: 6),
            const Icon(Icons.visibility_rounded, size: 12, color: Colors.white70),
            const SizedBox(width: 2),
            Text('${watchers!}', style: RxTextDark.body(11, weight: FontWeight.w700)),
          ],
        ]),
      );
}

/// One item of a story: a picture or a video, with an optional caption.
class StoryItem {
  StoryItem({required this.url, this.video = false, this.caption = ''});
  final String url;
  final bool video;
  final String caption;
}

/// Full-screen stories, like on Instagram: bars at the top, tap left/right to move, hold to
/// pause, swipe down to close. [onAction] shows a button at the bottom (e.g. "Play now").
class StoryViewer extends StatefulWidget {
  const StoryViewer({super.key, required this.title, required this.icon, required this.items, this.actionLabel, this.onAction});
  final String title;
  final String icon;
  final List<StoryItem> items;
  final String? actionLabel;
  final VoidCallback? onAction;

  static Future<void> open(BuildContext context, StoryViewer viewer) => Navigator.of(context).push(PageRouteBuilder(
        opaque: false,
        transitionDuration: const Duration(milliseconds: 260),
        pageBuilder: (_, __, ___) => viewer,
        transitionsBuilder: (_, a, __, ch) => FadeTransition(opacity: a, child: ScaleTransition(scale: Tween(begin: 0.94, end: 1.0).animate(a), child: ch)),
      ));

  @override
  State<StoryViewer> createState() => _StoryViewerState();
}

class _StoryViewerState extends State<StoryViewer> with SingleTickerProviderStateMixin {
  late final AnimationController _bar = AnimationController(vsync: this, duration: const Duration(seconds: 6));
  int _i = 0;
  double _drag = 0;

  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    _bar.addStatusListener((s) {
      if (s == AnimationStatus.completed) _next();
    });
    _play();
  }

  void _play() {
    final item = widget.items[_i];
    _bar
      ..duration = item.video ? const Duration(seconds: 30) : const Duration(seconds: 6)
      ..forward(from: 0);
  }

  void _next() {
    if (_i < widget.items.length - 1) {
      setState(() => _i++);
      _play();
    } else {
      Navigator.of(context).maybePop();
    }
  }

  void _prev() {
    if (_i > 0) setState(() => _i--);
    _play();
  }

  @override
  void dispose() {
    _bar.dispose();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.items[_i];
    final w = MediaQuery.of(context).size.width;
    return Scaffold(
      backgroundColor: Colors.black.withAlpha((255 * (1 - (_drag / 400).clamp(0.0, 0.6))).round()),
      body: GestureDetector(
        onTapUp: (d) => (d.localPosition.dx < w / 3) != (Directionality.of(context) == TextDirection.rtl) ? _prev() : _next(),
        onLongPressStart: (_) => _bar.stop(),
        onLongPressEnd: (_) => _bar.forward(),
        onVerticalDragUpdate: (d) => setState(() => _drag = math.max(0, _drag + d.delta.dy)),
        onVerticalDragEnd: (_) {
          if (_drag > 120) {
            Navigator.of(context).maybePop();
          } else {
            setState(() => _drag = 0);
          }
        },
        child: Transform.translate(
          offset: Offset(0, _drag),
          child: Stack(fit: StackFit.expand, children: [
            KeyedSubtree(
              key: ValueKey(_i),
              child: item.video ? PromoVideo(url: item.url, fallback: '', muted: false, onEnd: _next) : DriftImage(url: item.url, seconds: 8),
            ),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: [0, 0.2, 0.65, 1],
                  colors: [Color(0xAA000000), Color(0x00000000), Color(0x00000000), Color(0xCC000000)],
                ),
              ),
            ),
            SafeArea(
              child: Column(children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 8, 10, 0),
                  child: Row(children: [
                    for (var k = 0; k < widget.items.length; k++)
                      Expanded(
                        child: Container(
                          height: 3,
                          margin: const EdgeInsets.symmetric(horizontal: 2),
                          decoration: BoxDecoration(color: const Color(0x55FFFFFF), borderRadius: BorderRadius.circular(2)),
                          child: k < _i
                              ? Container(color: Colors.white)
                              : k == _i
                                  ? AnimatedBuilder(
                                      animation: _bar,
                                      builder: (_, __) => FractionallySizedBox(
                                        alignment: AlignmentDirectional.centerStart,
                                        widthFactor: _bar.value,
                                        child: Container(decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(2))),
                                      ),
                                    )
                                  : null,
                        ),
                      ),
                  ]),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 10, 6, 0),
                  child: Row(children: [
                    ClipRRect(borderRadius: BorderRadius.circular(10), child: SizedBox(width: 34, height: 34, child: NetImage(widget.icon))),
                    const SizedBox(width: 10),
                    Expanded(child: Text(widget.title, style: RxTextDark.body(15, weight: FontWeight.w800))),
                    IconButton(onPressed: () => Navigator.of(context).maybePop(), icon: const Icon(Icons.close_rounded, color: Colors.white)),
                  ]),
                ),
                const Spacer(),
                if (item.caption.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 0, 20, 14),
                    child: Text(item.caption, textAlign: TextAlign.center, style: RxTextDark.display(22)),
                  ),
                if (widget.onAction != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 0, 20, 18),
                    child: RxButton(
                      label: widget.actionLabel ?? context.s.t('play_now'),
                      onPressed: () {
                        Navigator.of(context).pop();
                        widget.onAction!();
                      },
                    ),
                  ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Full-screen picture viewer for a gallery, with pinch to zoom.
class GalleryViewer extends StatelessWidget {
  const GalleryViewer({super.key, required this.items, required this.start});
  final List<StoryItem> items;
  final int start;
  @override
  Widget build(BuildContext context) {
    final page = PageController(initialPage: start);
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(children: [
        PageView.builder(
          controller: page,
          itemCount: items.length,
          itemBuilder: (_, i) => Stack(fit: StackFit.expand, children: [
            InteractiveViewer(minScale: 1, maxScale: 4, child: Center(child: Image.network(RemoteConfig.mediaUrl(items[i].url), fit: BoxFit.contain))),
            if (items[i].caption.isNotEmpty)
              Positioned(left: 20, right: 20, bottom: 40, child: Text(items[i].caption, textAlign: TextAlign.center, style: RxTextDark.display(20))),
          ]),
        ),
        SafeArea(
          child: Align(
            alignment: AlignmentDirectional.topEnd,
            child: IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.close_rounded, color: Colors.white, size: 28)),
          ),
        ),
      ]),
    );
  }
}

/// A horizontal row that keeps scrolling gently by itself until touched (for live cards).
class AutoScrollRow extends StatefulWidget {
  const AutoScrollRow({super.key, required this.height, required this.children});
  final double height;
  final List<Widget> children;
  @override
  State<AutoScrollRow> createState() => _AutoScrollRowState();
}

class _AutoScrollRowState extends State<AutoScrollRow> {
  final _c = ScrollController();
  Timer? _t;
  bool _touched = false;

  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(milliseconds: 3800), (_) {
      if (_touched || !_c.hasClients || widget.children.length < 3) return;
      final max = _c.position.maxScrollExtent;
      final next = _c.offset + 220;
      _c.animateTo(next > max + 10 ? 0 : math.min(next, max), duration: const Duration(milliseconds: 900), curve: Curves.easeInOutCubic);
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        height: widget.height,
        child: Listener(
          onPointerDown: (_) => _touched = true,
          child: ListView.separated(
            controller: _c,
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            itemCount: widget.children.length,
            separatorBuilder: (_, __) => const SizedBox(width: 12),
            itemBuilder: (_, i) => widget.children[i],
          ),
        ),
      );
}
