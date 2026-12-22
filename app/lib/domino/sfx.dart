import 'dart:async';

import 'package:audioplayers/audioplayers.dart';

/// Short table sounds. A few low-latency players are reused round-robin so quick
/// moves never cut each other off.
class DominoSfx {
  /// Tests have no sound device; they switch this off before building a table.
  static bool silent = false;

  /// Game sounds volume for every table (0 = muted), set from the volume button in a game and
  /// remembered on the phone.
  static double volume = 0.8;
  final List<AudioPlayer> _players = silent ? <AudioPlayer>[] : List.generate(4, (_) => AudioPlayer());
  int _next = 0;
  bool enabled = !silent;

  DominoSfx() {
    for (final p in _players) {
      unawaited(p.setPlayerMode(PlayerMode.lowLatency).catchError((_) {}));
      unawaited(p.setReleaseMode(ReleaseMode.stop).catchError((_) {}));
    }
  }

  int _clack = 0;
  int _felt = 0;

  void play(String name, {double volume = 1}) {
    if (!enabled || _players.isEmpty) return;
    // three slightly different knocks, so a bouncing pair of dice never sounds like a loop
    if (name == 'tw_clack') {
      _clack = (_clack + 1) % 3;
      if (_clack > 0) name = 'tw_clack${_clack + 1}';
    }
    // real recordings of dice landing and rolling on felt (7 takes, never the same twice in a row)
    if (name == 'ds_felt') {
      _felt = (_felt + 1 + DateTime.now().microsecond % 5) % 7;
      name = 'ds_felt${_felt + 1}';
    }
    final p = _players[_next];
    _next = (_next + 1) % _players.length;
    final v = (volume * DominoSfx.volume).clamp(0.0, 1.0);
    if (v <= 0.01) return;
    unawaited(p.play(AssetSource(name.startsWith('tw_') || name.startsWith('cd_') || name.startsWith('ds_') ? 'audio/$name.wav' : 'audio/dom_$name.wav'), volume: v).catchError((_) {}));
  }

  void dispose() {
    for (final p in _players) {
      unawaited(p.dispose().catchError((_) {}));
    }
  }
}
