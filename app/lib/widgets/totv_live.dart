import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:video_player/video_player.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/remote.dart';
import '../core/theme.dart';
import 'channel_video.dart';
import 'common.dart';
import 'media.dart';

/// The TOTV Live channel on the home page. It shows and hides by itself, the same way it does
/// in TOTV: the online settings say where the channel's state lives (visible / on air / title /
/// poster, the same switch the TOTV admin app uses) and the stream address. Nothing about it is
/// built into the app, so the channel can move or be switched off without a new version.
class TotvLiveCard extends StatefulWidget {
  const TotvLiveCard({super.key});
  @override
  State<TotvLiveCard> createState() => _TotvLiveCardState();
}

class _TotvLiveCardState extends State<TotvLiveCard> with WidgetsBindingObserver {
  Map<String, dynamic>? _state;
  Timer? _t;

  Map<String, dynamic> get _cfg => RemoteConfig.live;
  String get _url => '${_cfg['url'] ?? ''}'.trim();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _poll();
    _t = Timer.periodic(const Duration(seconds: 60), (_) => _poll());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) _poll();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _t?.cancel();
    super.dispose();
  }

  Future<void> _poll() async {
    Future.microtask(() {
      if (mounted) ChannelVideo.instance.refresh(AppScope.read(context));
    });
    if (_cfg['show'] != true || !_url.startsWith('https://')) {
      if (mounted && _state != null) setState(() => _state = null);
      return;
    }
    final stateUrl = '${_cfg['state'] ?? ''}';
    if (!stateUrl.startsWith('https://')) {
      // no state source: always shown while the settings say so
      if (mounted) setState(() => _state = {'visible': true, 'on_air': true});
      return;
    }
    final http = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await http.getUrl(Uri.parse(stateUrl));
      final key = '${_cfg['apikey'] ?? ''}';
      if (key.isNotEmpty) req.headers.set('apikey', key);
      final res = await req.close().timeout(const Duration(seconds: 6));
      final text = await res.transform(utf8.decoder).join();
      final v = jsonDecode(text);
      final row = v is List ? (v.isEmpty ? null : v.first) : v;
      if (mounted) setState(() => _state = row is Map ? row.cast<String, dynamic>() : null);
    } catch (_) {
      // keep the last known state
    } finally {
      http.close(force: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final st = _state;
    final name = '${_cfg['name'] ?? 'TOTV Live'}';
    final live = st != null && st['visible'] == true && st['on_air'] == true;
    // nothing on air: the channel plays its own video
    if (!live) {
      return ListenableBuilder(
        listenable: ChannelVideo.instance,
        builder: (context, _) => ChannelVideo.instance.on
            ? Padding(padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.xl), child: ChannelVideoCard(name: name))
            : _card(context, st, name),
      );
    }
    return _card(context, st, name);
  }

  Widget _card(BuildContext context, Map<String, dynamic>? st, String name) {
    if (st == null || st['visible'] != true) return const SizedBox.shrink();
    final s = context.s;
    final onAir = st['on_air'] == true;
    final title = '${st['title'] ?? ''}'.trim();
    final poster = '${st['poster'] ?? _cfg['poster'] ?? ''}'.trim();
    return Padding(
      padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.xl),
      child: GestureDetector(
        key: const ValueKey('totv_live_card'),
        onTap: () {
          if (!onAir) {
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('live_off'))));
            return;
          }
          HapticFeedback.selectionClick();
          Navigator.of(context).push(MaterialPageRoute(fullscreenDialog: true, builder: (_) => TotvLivePlayer(url: _url, title: title.isEmpty ? name : title)));
        },
        child: Container(
          height: 150,
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(22),
            color: RxDark.surface2,
            border: Border.all(color: onAir ? const Color(0xAAFF2D46) : const Color(0x22FFFFFF), width: 1.4),
            boxShadow: onAir ? [BoxShadow(color: const Color(0xFFFF2D46).withAlpha(45), blurRadius: 22, offset: const Offset(0, 8))] : null,
          ),
          child: Stack(fit: StackFit.expand, children: [
            if (poster.startsWith('http')) NetImage(poster),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(begin: Alignment.bottomCenter, end: Alignment.topCenter, colors: [Color(0xEE07070B), Color(0x2207070B)]),
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(color: onAir ? const Color(0xFFFF2D46) : const Color(0x33FFFFFF), borderRadius: BorderRadius.circular(20)),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      if (onAir) ...[const LiveDot(size: 7), const SizedBox(width: 5)],
                      Text(onAir ? s.t('live_now') : s.t('live_off'), style: RxTextDark.body(12, color: Colors.white, weight: FontWeight.w800)),
                    ]),
                  ),
                  const Spacer(),
                  Text(name, style: RxTextDark.display(16)),
                ]),
                const Spacer(),
                if (title.isNotEmpty) Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: RxTextDark.display(20)),
                const SizedBox(height: 6),
                if (onAir)
                  Row(children: [
                    const Icon(Icons.play_circle_fill_rounded, color: Colors.white, size: 22),
                    const SizedBox(width: 6),
                    Text(s.t('live_watch'), style: RxTextDark.body(14, weight: FontWeight.w800)),
                  ]),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Full-screen player for the channel (HLS). Reconnects by itself when the network drops.
class TotvLivePlayer extends StatefulWidget {
  const TotvLivePlayer({super.key, required this.url, required this.title});
  final String url;
  final String title;
  @override
  State<TotvLivePlayer> createState() => _TotvLivePlayerState();
}

class _TotvLivePlayerState extends State<TotvLivePlayer> {
  VideoPlayerController? _c;
  bool _failed = false;
  bool _controls = true;
  Timer? _hide;
  Timer? _watch;
  Duration _lastPos = Duration.zero;
  int _stuck = 0;

  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    SystemChrome.setPreferredOrientations([DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight, DeviceOrientation.portraitUp]);
    _open();
    _watch = Timer.periodic(const Duration(seconds: 4), (_) => _check());
  }

  Future<void> _open() async {
    final old = _c;
    final c = VideoPlayerController.networkUrl(Uri.parse(widget.url), formatHint: VideoFormat.hls);
    _c = c;
    if (mounted) setState(() => _failed = false);
    await old?.dispose();
    try {
      await c.initialize();
      await c.play();
      _stuck = 0;
      _hideSoon();
    } catch (_) {
      if (mounted && ChannelVideo.instance.ready) {
        // the broadcast does not answer: the channel's own video instead of a black screen
        unawaited(Navigator.of(context).pushReplacement(MaterialPageRoute(fullscreenDialog: true, builder: (_) => const ChannelVideoPage())));
        return;
      }
      if (mounted) setState(() => _failed = true);
    }
    if (mounted) setState(() {});
  }

  // a live stream that stops moving for ~12 seconds is reopened (silently)
  void _check() {
    final c = _c;
    if (c == null || !c.value.isInitialized) return;
    final p = c.value.position;
    if (c.value.hasError) {
      _open();
      return;
    }
    if (p == _lastPos && c.value.isPlaying) {
      if (++_stuck >= 3) _open();
    } else {
      _stuck = 0;
    }
    _lastPos = p;
  }

  void _hideSoon() {
    _hide?.cancel();
    _hide = Timer(const Duration(seconds: 3), () {
      if (mounted) setState(() => _controls = false);
    });
  }

  @override
  void dispose() {
    _hide?.cancel();
    _watch?.cancel();
    _c?.dispose();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    final ready = c != null && c.value.isInitialized;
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
            child: ready
                ? AspectRatio(aspectRatio: c.value.aspectRatio == 0 ? 16 / 9 : c.value.aspectRatio, child: VideoPlayer(c))
                : _failed
                    ? Column(mainAxisSize: MainAxisSize.min, children: [
                        Text(context.s.t('live_off'), style: RxTextDark.body(15)),
                        const SizedBox(height: 12),
                        TextButton(onPressed: _open, child: Text(context.s.t('retry'))),
                      ])
                    : const CircularProgressIndicator(color: Color(0xFFFF2D46), strokeWidth: 2),
          ),
          if (ready && c.value.isBuffering) const Center(child: CircularProgressIndicator(color: Colors.white54, strokeWidth: 2)),
          AnimatedOpacity(
            opacity: _controls ? 1 : 0,
            duration: const Duration(milliseconds: 200),
            child: SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.close_rounded, color: Colors.white, size: 28)),
                  const SizedBox(width: 4),
                  const Padding(padding: EdgeInsets.only(top: 14), child: LiveDot(size: 8)),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 9),
                      child: Text(widget.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(15, weight: FontWeight.w800)),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}
