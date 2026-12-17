import 'dart:async';

import 'package:audioplayers/audioplayers.dart';

/// Short table sounds. A few low-latency players are reused round-robin so quick
/// moves never cut each other off.
class DominoSfx {
  final List<AudioPlayer> _players = List.generate(4, (_) => AudioPlayer());
  int _next = 0;
  bool enabled = true;

  DominoSfx() {
    for (final p in _players) {
      unawaited(p.setPlayerMode(PlayerMode.lowLatency).catchError((_) {}));
      unawaited(p.setReleaseMode(ReleaseMode.stop).catchError((_) {}));
    }
  }

  void play(String name, {double volume = 1}) {
    if (!enabled) return;
    final p = _players[_next];
    _next = (_next + 1) % _players.length;
    unawaited(p.play(AssetSource(name.startsWith('tw_') || name.startsWith('cd_') ? 'audio/$name.wav' : 'audio/dom_$name.wav'), volume: volume).catchError((_) {}));
  }

  void dispose() {
    for (final p in _players) {
      unawaited(p.dispose().catchError((_) {}));
    }
  }
}
