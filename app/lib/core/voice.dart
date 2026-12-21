import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'app_state.dart';
import 'nakama.dart';

/// Voice between the players of one match, phone to phone (WebRTC).
///
/// Cost: the sound goes straight from one phone to the other, so it uses no server at all.
/// Only when two mobile networks cannot reach each other does it pass through a relay (TURN):
/// the game server hands out short-lived relay passwords from Cloudflare (1,000 GB a month
/// free), or only the free STUN service when no relay key is set.
///
/// The offer/answer/candidates travel inside the match itself (op code 90), so nobody outside
/// the match can join the call. Each player decides: microphone on/off, and hear the other
/// player or not.
class VoiceChat extends ChangeNotifier {
  VoiceChat({required this.app, required this.matchId, required this.me});

  final AppState app;
  final String matchId;
  final String me;

  static const op = 90;

  NakamaSocket? _sock;
  StreamSubscription<MatchData>? _sub;
  MediaStream? _local;
  final Map<String, RTCPeerConnection> _peers = {};
  final Map<String, List<RTCIceCandidate>> _early = {};
  final Set<String> _greeted = {};
  List<Map<String, dynamic>> _ice = const [
    {'urls': 'stun:stun.cloudflare.com:3478'},
  ];

  bool micOn = false; // the microphone starts off: a player turns it on to talk
  bool hearOn = true; // hear the other player
  bool speaker = true; // loudspeaker instead of the ear piece
  bool started = false;
  bool failed = false;
  final Set<String> connected = {};

  Future<void> start() async {
    if (started) return;
    started = true;
    try {
      final r = await app.rpc('voice_ice');
      final list = (r['iceServers'] as List?)?.cast<Map>().map((m) => m.cast<String, dynamic>()).toList();
      if (list != null && list.isNotEmpty) _ice = list;
    } catch (_) {}
    try {
      _local = await navigator.mediaDevices.getUserMedia({
        'audio': {'echoCancellation': true, 'noiseSuppression': true, 'autoGainControl': true},
        'video': false,
      });
      for (final t in _local!.getAudioTracks()) {
        t.enabled = micOn;
      }
      await Helper.setSpeakerphoneOn(speaker);
    } catch (_) {
      failed = true; // no microphone permission: the player can still hear the others
    }
    _sock = await app.socket();
    _sub = _sock!.onMatchData.listen(_onData);
    _send({'t': 'hello'});
    notifyListeners();
  }

  void _send(Map<String, dynamic> body) {
    try {
      _sock?.sendMatchData(matchId, op, {...body, 'from': me});
    } catch (_) {}
  }

  Future<RTCPeerConnection> _peer(String other) async {
    final have = _peers[other];
    if (have != null) return have;
    final pc = await createPeerConnection({'iceServers': _ice, 'sdpSemantics': 'unified-plan'});
    _peers[other] = pc;
    if (_local != null) {
      for (final t in _local!.getAudioTracks()) {
        await pc.addTrack(t, _local!);
      }
    } else {
      await pc.addTransceiver(kind: RTCRtpMediaType.RTCRtpMediaTypeAudio, init: RTCRtpTransceiverInit(direction: TransceiverDirection.RecvOnly));
    }
    pc.onIceCandidate = (c) {
      if (c.candidate != null) _send({'t': 'ice', 'to': other, 'c': c.candidate, 'm': c.sdpMid, 'i': c.sdpMLineIndex});
    };
    pc.onTrack = (e) {
      for (final t in e.streams.isNotEmpty ? e.streams.first.getAudioTracks() : <MediaStreamTrack>[]) {
        t.enabled = hearOn;
      }
    };
    pc.onConnectionState = (s) {
      if (s == RTCPeerConnectionState.RTCPeerConnectionStateConnected) {
        connected.add(other);
      } else if (s == RTCPeerConnectionState.RTCPeerConnectionStateFailed || s == RTCPeerConnectionState.RTCPeerConnectionStateClosed) {
        connected.remove(other);
      }
      notifyListeners();
    };
    return pc;
  }

  Future<void> _onData(MatchData d) async {
    if (d.matchId != matchId || d.opCode != op) return;
    final b = d.data;
    final from = '${b['from'] ?? d.senderId ?? ''}';
    if (from.isEmpty || from == me) return;
    final to = b['to'];
    if (to != null && to != me) return;
    try {
      switch (b['t']) {
        case 'hello':
          // the player with the smaller id calls; the other one answers
          if (!_greeted.contains(from)) {
            _greeted.add(from);
            _send({'t': 'hello'});
          }
          if (me.compareTo(from) < 0 && !_peers.containsKey(from)) {
            final pc = await _peer(from);
            final offer = await pc.createOffer({'offerToReceiveAudio': true});
            await pc.setLocalDescription(offer);
            _send({'t': 'offer', 'to': from, 'sdp': offer.sdp});
          }
          break;
        case 'offer':
          final pc = await _peer(from);
          await pc.setRemoteDescription(RTCSessionDescription('${b['sdp']}', 'offer'));
          for (final c in _early.remove(from) ?? const <RTCIceCandidate>[]) {
            await pc.addCandidate(c);
          }
          final ans = await pc.createAnswer({'offerToReceiveAudio': true});
          await pc.setLocalDescription(ans);
          _send({'t': 'answer', 'to': from, 'sdp': ans.sdp});
          break;
        case 'answer':
          final pc = _peers[from];
          if (pc != null) {
            await pc.setRemoteDescription(RTCSessionDescription('${b['sdp']}', 'answer'));
            for (final c in _early.remove(from) ?? const <RTCIceCandidate>[]) {
              await pc.addCandidate(c);
            }
          }
          break;
        case 'ice':
          final c = RTCIceCandidate('${b['c']}', b['m'] as String?, (b['i'] as num?)?.toInt());
          final pc = _peers[from];
          if (pc == null || await pc.getRemoteDescription() == null) {
            (_early[from] ??= []).add(c);
          } else {
            await pc.addCandidate(c);
          }
          break;
      }
    } catch (_) {}
  }

  void setMic(bool on) {
    micOn = on;
    for (final t in _local?.getAudioTracks() ?? const <MediaStreamTrack>[]) {
      t.enabled = on;
    }
    notifyListeners();
  }

  Future<void> setHear(bool on) async {
    hearOn = on;
    for (final pc in _peers.values) {
      for (final r in await pc.getReceivers()) {
        r.track?.enabled = on;
      }
    }
    notifyListeners();
  }

  Future<void> setSpeaker(bool on) async {
    speaker = on;
    try {
      await Helper.setSpeakerphoneOn(on);
    } catch (_) {}
    notifyListeners();
  }

  @override
  Future<void> dispose() async {
    await _sub?.cancel();
    for (final pc in _peers.values) {
      try {
        await pc.close();
      } catch (_) {}
    }
    _peers.clear();
    try {
      for (final t in _local?.getTracks() ?? const <MediaStreamTrack>[]) {
        await t.stop();
      }
      await _local?.dispose();
    } catch (_) {}
    super.dispose();
  }
}
