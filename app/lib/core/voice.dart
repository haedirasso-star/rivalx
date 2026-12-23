import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'app_state.dart';
import 'nakama.dart';

/// Voice between the players of one match, phone to phone (WebRTC).
///
/// Nothing is opened until somebody turns a microphone on: no microphone, no call, and the
/// phone keeps its normal clear sound for the game. The microphone is only taken while its
/// owner has it on, and given back when they turn it off.
///
/// Cost: the sound goes straight from one phone to the other. Only when two mobile networks
/// cannot reach each other does it pass through a relay (TURN), whose short-lived passwords
/// come from the game server.
///
/// The offer/answer/candidates travel inside the match itself (op code 90), so nobody outside
/// the match can join the call.
class VoiceChat extends ChangeNotifier {
  VoiceChat({required this.app, required this.matchId, required this.me});

  final AppState app;
  final String matchId;
  final String me;

  static const op = 90;

  StreamSubscription<MatchData>? _sub;
  MediaStream? _local;
  final Map<String, RTCPeerConnection> _peers = {};
  final Map<String, List<RTCIceCandidate>> _early = {};
  final Map<String, MediaStreamTrack> _heard = {};
  List<Map<String, dynamic>>? _ice;
  bool _closed = false;

  bool micOn = false; // the microphone starts off: a player turns it on to talk
  bool hearOn = true; // hear the other player
  bool speaker = true; // loudspeaker instead of the ear piece
  double rivalVolume = 1; // 0..1
  bool failed = false; // no microphone permission
  bool busy = false; // the microphone is opening
  final Set<String> connected = {};
  bool get calling => _peers.isNotEmpty;

  // Cleaning is asked for in both ways the phone's sound engine reads it: Android only looks
  // inside "optional", the others at the plain names.
  static const _clean = {
    'echoCancellation': true,
    'noiseSuppression': true,
    'autoGainControl': true,
    'mandatory': <String, dynamic>{},
    'optional': [
      {'echoCancellation': true},
      {'googEchoCancellation': true},
      {'googEchoCancellation2': true},
      {'googDAEchoCancellation': true},
      {'googNoiseSuppression': true},
      {'googNoiseSuppression2': true},
      {'googAutoGainControl': true},
      {'googHighpassFilter': true},
      {'googTypingNoiseDetection': true},
    ],
  };

  void start() {
    _sub ??= app.matchData.listen(_onData);
    // whoever is already talking calls me
    _send({'t': 'hello'});
  }

  void _send(Map<String, dynamic> body) => app.sendMatch(matchId, op, {...body, 'from': me});

  void _changed() {
    if (!_closed) notifyListeners();
  }

  /// Back after a lost connection: the old call is dead, so start it again.
  Future<void> lineBack() async {
    await _hangUp();
    _send({'t': 'hello', if (micOn) 're': true});
    _changed();
  }

  Future<void> _hangUp() async {
    final old = _peers.values.toList();
    _peers.clear();
    _early.clear();
    _heard.clear();
    connected.clear();
    for (final pc in old) {
      try {
        await pc.close();
      } catch (_) {}
    }
  }

  Future<void> _drop(String other) async {
    final pc = _peers.remove(other);
    _early.remove(other);
    _heard.remove(other);
    connected.remove(other);
    try {
      await pc?.close();
    } catch (_) {}
  }

  Future<RTCPeerConnection> _peer(String other) async {
    final have = _peers[other];
    if (have != null) return have;
    if (_ice == null) {
      try {
        final r = await app.rpc('voice_ice');
        _ice = (r['iceServers'] as List?)?.cast<Map>().map((m) => m.cast<String, dynamic>()).toList();
      } catch (_) {}
    }
    final pc = await createPeerConnection({
      'iceServers': _ice ?? const [
        {'urls': 'stun:stun.cloudflare.com:3478'},
      ],
      'sdpSemantics': 'unified-plan',
    });
    _peers[other] = pc;
    final mine = _local;
    if (mine != null) {
      for (final t in mine.getAudioTracks()) {
        await pc.addTrack(t, mine);
      }
    } else {
      await pc.addTransceiver(kind: RTCRtpMediaType.RTCRtpMediaTypeAudio, init: RTCRtpTransceiverInit(direction: TransceiverDirection.RecvOnly));
    }
    pc.onIceCandidate = (c) {
      if (c.candidate != null) _send({'t': 'ice', 'to': other, 'c': c.candidate, 'm': c.sdpMid, 'i': c.sdpMLineIndex});
    };
    pc.onTrack = (e) {
      if (e.track.kind != 'audio') return;
      _heard[other] = e.track;
      e.track.enabled = hearOn;
      _applyVolume();
    };
    pc.onConnectionState = (s) {
      if (_peers[other] != pc) return;
      if (s == RTCPeerConnectionState.RTCPeerConnectionStateConnected) {
        connected.add(other);
        _route();
      } else if (s == RTCPeerConnectionState.RTCPeerConnectionStateFailed) {
        // the network changed under the call: one of the two calls again
        connected.remove(other);
        if (me.compareTo(other) < 0) {
          Future.delayed(const Duration(seconds: 1), () {
            if (!_closed && _peers[other] == pc) lineBack();
          });
        }
      } else if (s == RTCPeerConnectionState.RTCPeerConnectionStateClosed) {
        connected.remove(other);
      }
      _changed();
    };
    return pc;
  }

  /// Speech settings for the voice codec: repairs lost packets, sends nothing in silence
  /// (so the room's hum is not heard), and stays light on mobile data.
  static String _speech(String? sdp) => (sdp ?? '').replaceAll(RegExp(r'useinbandfec=1(?!;usedtx)'), 'useinbandfec=1;usedtx=1;stereo=0;maxaveragebitrate=32000');

  Future<void> _call(String other) async {
    final pc = await _peer(other);
    final offer = await pc.createOffer({'offerToReceiveAudio': true});
    final sdp = _speech(offer.sdp);
    await pc.setLocalDescription(RTCSessionDescription(sdp, 'offer'));
    _send({'t': 'offer', 'to': other, 'sdp': sdp});
  }

  Future<void> _onData(MatchData d) async {
    if (d.matchId != matchId || d.opCode != op || _closed) return;
    final b = d.data;
    final from = '${b['from'] ?? d.senderId ?? ''}';
    if (from.isEmpty || from == me) return;
    final to = b['to'];
    if (to != null && to != me) return;
    try {
      switch (b['t']) {
        case 'hello':
          if (b['re'] == true) {
            // they (re)opened their microphone: begin a new call; the smaller id dials
            await _drop(from);
            if (me.compareTo(from) < 0) {
              await _call(from);
            } else {
              _send({'t': 'hello', 'go': true});
            }
          } else if (b['go'] == true) {
            if (me.compareTo(from) < 0) {
              await _drop(from);
              await _call(from);
            }
          } else if (micOn) {
            // they just sat down and I am talking
            await _drop(from);
            _send({'t': 'hello', 're': true});
          }
          break;
        case 'offer':
          await _drop(from);
          final pc = await _peer(from);
          await pc.setRemoteDescription(RTCSessionDescription('${b['sdp']}', 'offer'));
          await _flush(from, pc);
          final ans = await pc.createAnswer({'offerToReceiveAudio': true});
          final sdp = _speech(ans.sdp);
          await pc.setLocalDescription(RTCSessionDescription(sdp, 'answer'));
          _send({'t': 'answer', 'to': from, 'sdp': sdp});
          break;
        case 'answer':
          final pc = _peers[from];
          if (pc != null) {
            await pc.setRemoteDescription(RTCSessionDescription('${b['sdp']}', 'answer'));
            await _flush(from, pc);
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
    _changed();
  }

  Future<void> _flush(String from, RTCPeerConnection pc) async {
    for (final c in _early.remove(from) ?? const <RTCIceCandidate>[]) {
      await pc.addCandidate(c);
    }
  }

  Future<void> setMic(bool on) async {
    if (busy) return;
    busy = true;
    _changed();
    try {
      if (on && _local == null) {
        try {
          _local = await navigator.mediaDevices.getUserMedia({'audio': _clean, 'video': false});
          failed = false;
        } catch (_) {
          failed = true;
          return;
        }
        micOn = true;
        // the call is made again, this time with my voice in it
        await _hangUp();
        _send({'t': 'hello', 're': true});
      } else {
        micOn = on;
        for (final t in _local?.getAudioTracks() ?? const <MediaStreamTrack>[]) {
          t.enabled = on;
        }
      }
    } finally {
      busy = false;
      _changed();
    }
  }

  void _applyVolume() {
    for (final t in _heard.values) {
      Helper.setVolume(hearOn ? rivalVolume : 0, t).catchError((_) {});
    }
  }

  void setHear(bool on) {
    hearOn = on;
    for (final t in _heard.values) {
      t.enabled = on;
    }
    _applyVolume();
    _changed();
  }

  void setRivalVolume(double v) {
    rivalVolume = v;
    if (v > 0.01 && !hearOn) return setHear(true);
    _applyVolume();
    _changed();
  }

  Future<void> _route() async {
    try {
      await Helper.setSpeakerphoneOn(speaker);
    } catch (_) {}
  }

  Future<void> setSpeaker(bool on) async {
    speaker = on;
    if (calling) await _route();
    _changed();
  }

  @override
  Future<void> dispose() async {
    _closed = true;
    await _sub?.cancel();
    await _hangUp();
    try {
      for (final t in _local?.getTracks() ?? const <MediaStreamTrack>[]) {
        await t.stop();
      }
      await _local?.dispose();
    } catch (_) {}
    super.dispose();
  }
}
