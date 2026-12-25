import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:video_player/video_player.dart';

import '../core/i18n.dart';
import '../core/net/net.dart';
import '../core/remote.dart';
import '../core/theme.dart';
import 'common.dart';

/// The channel's picture. When the online settings hold a WebRTC playback address (`live.whep`,
/// the WHEP standard) the picture comes that way, well under a second behind the camera; when it
/// does not start in a few seconds, the ordinary HLS address plays instead. Whichever is playing
/// is reopened by itself when it stops moving.
class LiveVideo extends StatefulWidget {
  const LiveVideo({super.key, this.onDead});

  /// Neither address answers.
  final VoidCallback? onDead;

  static String get whep => '${RemoteConfig.live['whep'] ?? ''}'.trim();
  static String get hls => '${RemoteConfig.live['url'] ?? ''}'.trim();
  static bool get can => whep.startsWith('https://') || hls.startsWith('https://');

  @override
  State<LiveVideo> createState() => _LiveVideoState();
}

class _LiveVideoState extends State<LiveVideo> {
  RTCPeerConnection? _pc;
  RTCVideoRenderer? _r;
  VideoPlayerController? _c;
  Timer? _watch;
  Duration _last = Duration.zero;
  int _stuck = 0, _turn = 0, _tries = 0;
  bool _rtcOn = false, _failed = false;

  @override
  void initState() {
    super.initState();
    _open();
    _watch = Timer.periodic(const Duration(seconds: 3), (_) => _check());
  }

  Future<void> _closeRtc() async {
    final pc = _pc, r = _r;
    _pc = null;
    _r = null;
    _rtcOn = false;
    try {
      await pc?.close();
      r?.srcObject = null;
      await r?.dispose();
    } catch (_) {}
  }

  Future<void> _open() async {
    final turn = ++_turn;
    _stuck = 0;
    if (mounted) setState(() => _failed = false);
    final old = _c;
    _c = null;
    await _closeRtc();
    await old?.dispose();
    if (!mounted || turn != _turn) return;
    if (LiveVideo.whep.startsWith('https://') && _tries < 3) {
      _tries++;
      try {
        if (await _rtc(turn)) return;
      } catch (_) {}
      if (!mounted || turn != _turn) return;
      await _closeRtc();
    }
    if (LiveVideo.hls.startsWith('https://')) {
      final c = VideoPlayerController.networkUrl(Uri.parse(LiveVideo.hls), formatHint: VideoFormat.hls);
      try {
        await c.initialize().timeout(const Duration(seconds: 15));
        if (!mounted || turn != _turn) return unawaited(c.dispose());
        await c.play();
        setState(() => _c = c);
        return;
      } catch (_) {
        unawaited(c.dispose());
      }
    }
    if (!mounted || turn != _turn) return;
    setState(() => _failed = true);
    widget.onDead?.call();
  }

  /// WHEP: one offer out, one answer back, then the picture. True once frames arrive.
  Future<bool> _rtc(int turn) async {
    final r = RTCVideoRenderer();
    await r.initialize();
    final pc = await createPeerConnection({
      'iceServers': [
        {'urls': 'stun:stun.cloudflare.com:3478'},
      ],
      'sdpSemantics': 'unified-plan',
      'bundlePolicy': 'max-bundle',
    });
    if (!mounted || turn != _turn) {
      await pc.close();
      await r.dispose();
      return true;
    }
    _pc = pc;
    _r = r;
    final first = Completer<bool>(), gathered = Completer<void>();
    r.onFirstFrameRendered = () => first.isCompleted ? null : first.complete(true);
    pc.onIceGatheringState = (s) {
      if (s == RTCIceGatheringState.RTCIceGatheringStateComplete && !gathered.isCompleted) gathered.complete();
    };
    pc.onTrack = (e) {
      if (e.streams.isNotEmpty) r.srcObject = e.streams.first;
    };
    pc.onConnectionState = (s) {
      if (s == RTCPeerConnectionState.RTCPeerConnectionStateFailed) {
        if (!first.isCompleted) {
          first.complete(false);
        } else if (mounted && _pc == pc) {
          _open();
        }
      }
    };
    for (final k in [RTCRtpMediaType.RTCRtpMediaTypeVideo, RTCRtpMediaType.RTCRtpMediaTypeAudio]) {
      await pc.addTransceiver(kind: k, init: RTCRtpTransceiverInit(direction: TransceiverDirection.RecvOnly));
    }
    await pc.setLocalDescription(await pc.createOffer());
    await gathered.future.timeout(const Duration(milliseconds: 900), onTimeout: () {});
    final offer = (await pc.getLocalDescription())?.sdp ?? '';
    final a = await netSend('POST', Uri.parse(LiveVideo.whep), headers: {'Content-Type': 'application/sdp'}, body: offer, wait: const Duration(seconds: 6));
    if (a.status != 201 && a.status != 200) return false;
    await pc.setRemoteDescription(RTCSessionDescription(a.body, 'answer'));
    if (mounted) setState(() {}); // the renderer has to be on the page for frames to be drawn
    final ok = await first.future.timeout(const Duration(seconds: 7), onTimeout: () => (r.videoWidth) > 0);
    if (ok && mounted && turn == _turn) {
      _tries = 0;
      setState(() => _rtcOn = true);
    }
    return ok;
  }

  void _check() {
    if (!mounted) return;
    if (_failed) {
      _tries = 0;
      if (++_stuck >= 5) _open(); // the channel may have come back
      return;
    }
    final c = _c;
    if (c == null || !c.value.isInitialized) return;
    final p = c.value.position;
    if (c.value.hasError || (p == _last && c.value.isPlaying && ++_stuck >= 4)) {
      _tries = 0;
      _open();
    } else if (p != _last) {
      _stuck = 0;
    }
    _last = p;
  }

  @override
  void dispose() {
    _turn++;
    _watch?.cancel();
    _c?.dispose();
    _closeRtc();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c, r = _r;
    const wait = Center(child: SizedBox(width: 30, height: 30, child: CircularProgressIndicator(color: Colors.white70, strokeWidth: 2.4)));
    return ColoredBox(
      color: Colors.black,
      child: Stack(fit: StackFit.expand, children: [
        if (c != null && c.value.isInitialized)
          Center(child: AspectRatio(aspectRatio: c.value.aspectRatio == 0 ? 16 / 9 : c.value.aspectRatio, child: VideoPlayer(c)))
        else if (r != null)
          RTCVideoView(r, objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitContain)
        else if (_failed)
          Center(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text(context.s.t('live_off'), style: RxTextDark.body(15)),
              TextButton(
                onPressed: () {
                  _tries = 0;
                  _open();
                },
                child: Text(context.s.t('retry')),
              ),
            ]),
          ),
        if (!_failed && !_rtcOn && c == null) wait,
      ]),
    );
  }
}

/// The channel's screen inside a page: a poster until it is touched, then the picture plays in
/// its place; the corner button fills the phone with it.
class LiveScreen extends StatefulWidget {
  const LiveScreen({super.key, required this.name, required this.title, required this.poster, required this.onFull});
  final String name, title;
  final Widget? poster;
  final VoidCallback onFull;
  @override
  State<LiveScreen> createState() => _LiveScreenState();
}

class _LiveScreenState extends State<LiveScreen> {
  bool _on = false;

  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: AspectRatio(
          aspectRatio: 16 / 9,
          child: Stack(fit: StackFit.expand, children: [
            if (_on)
              const LiveVideo()
            else
              Semantics(
                button: true,
                label: context.s.t('live_watch'),
                child: GestureDetector(
                  key: const ValueKey('live_screen'),
                  onTap: () {
                    HapticFeedback.selectionClick();
                    setState(() => _on = true);
                  },
                  child: ColoredBox(
                    color: const Color(0xFF101417),
                    child: Stack(fit: StackFit.expand, children: [
                      if (widget.poster != null) widget.poster!,
                      const ColoredBox(color: Color(0x59000000)),
                      const Center(child: Icon(Icons.play_circle_fill_rounded, color: Colors.white, size: 62)),
                      PositionedDirectional(
                        start: 14,
                        end: 14,
                        bottom: 11,
                        child: Text(widget.title.isEmpty ? widget.name : widget.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(15.5, weight: FontWeight.w800)),
                      ),
                    ]),
                  ),
                ),
              ),
            PositionedDirectional(
              top: 10,
              start: 10,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                decoration: BoxDecoration(color: const Color(0xFFE0263C), borderRadius: BorderRadius.circular(9)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [const LiveDot(size: 6), const SizedBox(width: 6), Text(widget.name, style: RxTextDark.body(12.5, color: Colors.white, weight: FontWeight.w800))]),
              ),
            ),
            if (_on)
              PositionedDirectional(
                bottom: 4,
                end: 4,
                child: IconButton(
                  tooltip: context.s.t('live_full'),
                  onPressed: () {
                    setState(() => _on = false); // one picture at a time
                    widget.onFull();
                  },
                  icon: const Icon(Icons.fullscreen_rounded, color: Colors.white, size: 30),
                ),
              ),
          ]),
        ),
      );
}
