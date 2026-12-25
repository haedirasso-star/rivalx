import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:video_player/video_player.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import 'clip_store.dart';

/// The channel's own video, set in the dashboard: it plays while nothing is on air. An uploaded
/// file is fetched once in small parts and kept on the phone, so it starts at once afterwards.
class ChannelVideo extends ChangeNotifier {
  ChannelVideo._();
  static final instance = ChannelVideo._();

  bool on = false;
  String title = '';
  String url = '';

  /// Where the file is, once it is on the phone.
  String? file;

  /// 0..1 while the file is coming.
  double progress = 0;

  String _id = '';
  bool _busy = false;

  bool get ready => on && (url.isNotEmpty || file != null);

  /// A long video comes as three files side by side, …/1080.mp4, 720.mp4 and 480.mp4; the
  /// dashboard holds the link of any one of them.
  static final _files = RegExp(r'/(1080|720|480)\.mp4$');
  List<int> get qualities => _files.hasMatch(url) ? const [1080, 720, 480] : const [];

  /// The quality the player chose; 0 is automatic: the best, and one step down when it stops to load.
  int quality = 0;

  VideoPlayerController player({int q = 0}) {
    final options = VideoPlayerOptions(mixWithOthers: true);
    final f = file;
    if (f != null) return clipPlayer(f, options);
    return VideoPlayerController.networkUrl(Uri.parse(q > 0 && qualities.isNotEmpty ? url.replaceFirst(_files, '/$q.mp4') : url), videoPlayerOptions: options);
  }

  /// Asks what the channel plays; brings the file when it is new.
  Future<void> refresh(AppState app) async {
    if (_busy) return;
    _busy = true;
    try {
      final r = await app.rpc('channel_get');
      final id = '${r['id'] ?? ''}';
      on = r['on'] == true;
      title = '${r['title'] ?? ''}'.trim();
      url = '${r['url'] ?? ''}'.trim();
      if (id != _id) {
        file = null;
        progress = 0;
        _id = id;
      }
      notifyListeners();
      if (on && id.isNotEmpty && file == null) await _fetch(app, id, (r['parts'] as num?)?.toInt() ?? 0);
    } catch (_) {
      // an older server, or no connection: nothing to show, tried again later
    } finally {
      _busy = false;
    }
  }

  Future<void> _fetch(AppState app, String id, int parts) async {
    if (!RegExp(r'^[a-z0-9]{8,24}$').hasMatch(id) || parts < 1) return;
    final done = await clipKeep(id, parts, (n) async {
      const together = 3;
      final got = await Future.wait([
        for (var i = n; i < parts && i < n + together; i++) app.rpc('channel_part', {'id': id, 'n': i}),
      ]);
      progress = (n + got.length) / parts;
      notifyListeners();
      return [for (final g in got) base64Decode('${g['d']}')];
    });
    if (_id == id) {
      file = done;
      progress = 1;
      notifyListeners();
    }
  }
}

/// Plays the channel's video in the home card: by itself, without sound, over and over.
class ChannelPreview extends StatefulWidget {
  const ChannelPreview({super.key, this.paused = false});
  final bool paused;
  @override
  State<ChannelPreview> createState() => _ChannelPreviewState();
}

class _ChannelPreviewState extends State<ChannelPreview> with WidgetsBindingObserver {
  VideoPlayerController? _c;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  Future<void> _start() async {
    final c = _c = ChannelVideo.instance.player(q: 480); // the small card needs no more
    try {
      await c.initialize();
      await c.setVolume(0);
      await c.setLooping(true);
      if (_shown && !widget.paused) await c.play();
      if (mounted) setState(() {});
    } catch (_) {
      // the poster stays
    }
  }

  bool _shown = true;

  /// Plays only while it can be seen: not under a game table, not on another page.
  void _apply() => _shown && !widget.paused ? _c?.play() : _c?.pause();

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _shown = TickerMode.of(context);
    _apply();
  }

  @override
  void didUpdateWidget(ChannelPreview old) {
    super.didUpdateWidget(old);
    if (old.paused != widget.paused) _apply();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) _apply();
    if (s == AppLifecycleState.paused) _c?.pause();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    if (c == null || !c.value.isInitialized) return const SizedBox.expand();
    return FittedBox(fit: BoxFit.cover, clipBehavior: Clip.hardEdge, child: SizedBox(width: c.value.size.width, height: c.value.size.height, child: VideoPlayer(c)));
  }
}

/// The channel's video on the whole screen, with sound. It is a recording, so it never says "live".
class ChannelVideoPage extends StatefulWidget {
  const ChannelVideoPage({super.key});
  @override
  State<ChannelVideoPage> createState() => _ChannelVideoPageState();
}

class _ChannelVideoPageState extends State<ChannelVideoPage> {
  late int _q = _best;
  late VideoPlayerController _c = ChannelVideo.instance.player(q: _q);
  Timer? _watch;
  int _waited = 0;
  bool _failed = false, _changing = false;

  int get _best => ChannelVideo.instance.quality > 0 ? ChannelVideo.instance.quality : (ChannelVideo.instance.qualities.firstOrNull ?? 0);
  bool _controls = true;
  Timer? _hide;

  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    SystemChrome.setPreferredOrientations([DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight, DeviceOrientation.portraitUp]);
    _open();
    if (ChannelVideo.instance.qualities.isNotEmpty) _watch = Timer.periodic(const Duration(seconds: 1), (_) => _slow());
  }

  /// Automatic: four seconds of waiting take the next smaller file.
  void _slow() {
    if (ChannelVideo.instance.quality != 0 || _changing || _failed) return;
    _waited = !_c.value.isInitialized || _c.value.isBuffering ? _waited + 1 : 0;
    final all = ChannelVideo.instance.qualities, i = all.indexOf(_q);
    if (_waited >= (_c.value.isInitialized ? 4 : 8) && i >= 0 && i < all.length - 1) _take(all[i + 1]);
  }

  /// The same moment of the video from another file; the old picture stays until it is ready.
  Future<void> _take(int q) async {
    if (q == _q || _changing) return;
    _changing = true;
    _waited = 0;
    final old = _c, at = old.value.position, play = !old.value.isInitialized || old.value.isPlaying;
    final next = ChannelVideo.instance.player(q: q);
    try {
      await next.initialize();
      await next.setLooping(true);
      if (at > Duration.zero) await next.seekTo(at);
      if (!mounted) return unawaited(next.dispose());
      setState(() {
        _c = next;
        _q = q;
        _failed = false;
      });
      if (play) await next.play();
      unawaited(old.dispose());
    } catch (_) {
      unawaited(next.dispose());
    } finally {
      _changing = false;
      if (mounted) setState(() {});
    }
  }

  Future<void> _choose() async {
    final v = ChannelVideo.instance;
    _hide?.cancel();
    final got = await showModalBottomSheet<int>(
      context: context,
      backgroundColor: RxDark.surface,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const SizedBox(height: 10),
          for (final q in [0, ...v.qualities])
            ListTile(
              key: ValueKey('ch_q_$q'),
              onTap: () => Navigator.of(c).pop(q),
              title: Text(q == 0 ? c.s.t('ch_auto') : '${q}p${q == 1080 ? '  Full HD' : (q == 720 ? '  HD' : '')}', style: RxTextDark.body(16, weight: FontWeight.w700)),
              trailing: v.quality == q ? const Icon(Icons.check_rounded, color: RxDark.flare) : null,
            ),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (!mounted) return;
    _hideSoon();
    if (got == null) return;
    v.quality = got;
    await _take(_best);
    if (mounted) setState(() {});
  }

  Future<void> _open() async {
    final c = _c;
    try {
      await _c.initialize();
      await _c.setLooping(true);
      await _c.play();
      _hideSoon();
    } catch (_) {
      _failed = _c == c; // not when another quality took over meanwhile
    }
    if (mounted) setState(() {});
  }

  void _hideSoon() {
    _hide?.cancel();
    _hide = Timer(const Duration(seconds: 3), () {
      if (mounted && _c.value.isPlaying) setState(() => _controls = false);
    });
  }

  @override
  void dispose() {
    _hide?.cancel();
    _watch?.cancel();
    _c.dispose();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = _c.value;
    final title = ChannelVideo.instance.title;
    return Scaffold(
      backgroundColor: Colors.black,
      body: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          setState(() => _controls = !_controls);
          if (_controls) _hideSoon();
        },
        child: Stack(fit: StackFit.expand, children: [
          Center(
            child: v.isInitialized
                ? AspectRatio(aspectRatio: v.aspectRatio == 0 ? 16 / 9 : v.aspectRatio, child: VideoPlayer(_c))
                : _failed
                    ? Text(s.t('ch_failed'), style: RxTextDark.body(15))
                    : const CircularProgressIndicator(color: RxDark.flare, strokeWidth: 2),
          ),
          IgnorePointer(
            ignoring: !_controls,
            child: AnimatedOpacity(
              opacity: _controls ? 1 : 0,
              duration: const Duration(milliseconds: 200),
              child: SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(children: [
                    Row(children: [
                      IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.close_rounded, color: Colors.white, size: 28)),
                      const SizedBox(width: 6),
                      Expanded(child: Text(title.isEmpty ? s.t('ch_video') : title, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(15, weight: FontWeight.w800))),
                    ]),
                    const Spacer(),
                    if (v.isInitialized)
                      Row(children: [
                        IconButton(
                          onPressed: () {
                            setState(() => _c.value.isPlaying ? _c.pause() : _c.play());
                            _hideSoon();
                          },
                          icon: Icon(v.isPlaying ? Icons.pause_rounded : Icons.play_arrow_rounded, color: Colors.white, size: 32),
                        ),
                        Expanded(
                          child: Directionality(
                            textDirection: TextDirection.ltr,
                            child: VideoProgressIndicator(_c, allowScrubbing: true, colors: const VideoProgressColors(playedColor: RxDark.flare, bufferedColor: Color(0x55FFFFFF), backgroundColor: Color(0x33FFFFFF))),
                          ),
                        ),
                        if (ChannelVideo.instance.qualities.isNotEmpty)
                          TextButton.icon(
                            key: const ValueKey('ch_quality'),
                            onPressed: _choose,
                            icon: const Icon(Icons.settings_rounded, color: Colors.white, size: 20),
                            label: Text('${_q}p', style: RxTextDark.body(14, weight: FontWeight.w800)),
                          ),
                      ]),
                  ]),
                ),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

/// The home card of the channel while nothing is on air.
class ChannelVideoCard extends StatefulWidget {
  const ChannelVideoCard({super.key, required this.name});
  final String name;
  @override
  State<ChannelVideoCard> createState() => _ChannelVideoCardState();
}

class _ChannelVideoCardState extends State<ChannelVideoCard> {
  bool _full = false;

  Future<void> _open() async {
    if (!ChannelVideo.instance.ready) return;
    HapticFeedback.selectionClick();
    setState(() => _full = true);
    await Navigator.of(context).push(MaterialPageRoute(fullscreenDialog: true, builder: (_) => const ChannelVideoPage()));
    if (mounted) setState(() => _full = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = ChannelVideo.instance;
    return GestureDetector(
      key: const ValueKey('channel_video_card'),
      onTap: _open,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(22),
        child: AspectRatio(
          aspectRatio: 16 / 9,
          child: Stack(fit: StackFit.expand, children: [
            Image.asset('assets/home/stadium.jpg', fit: BoxFit.cover),
            if (v.ready) ChannelPreview(key: ValueKey(v.file ?? v.url), paused: _full),
            const DecoratedBox(
              decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, stops: [0, .35, .6, 1], colors: [Color(0x80000000), Color(0x00000000), Color(0x00000000), Color(0xCC000000)])),
            ),
            Padding(
              padding: const EdgeInsets.all(14),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                    decoration: BoxDecoration(color: const Color(0x99000000), borderRadius: BorderRadius.circular(9)),
                    child: Text(s.t('ch_video'), style: RxTextDark.body(12, weight: FontWeight.w800)),
                  ),
                  const Spacer(),
                  Text(widget.name, style: RxTextDark.body(15, weight: FontWeight.w800)),
                ]),
                const Spacer(),
                Row(children: [
                  Expanded(
                    child: Text(
                      v.ready ? v.title : '${s.t('ch_loading')} ${(v.progress * 100).round()}%',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: RxTextDark.body(17, weight: FontWeight.w800),
                    ),
                  ),
                  if (v.ready) const Icon(Icons.fullscreen_rounded, color: Colors.white, size: 30),
                ]),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
