import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import '../core/browser.dart';

/// Short table sounds. Each sound is loaded once and stays ready, so a move is heard at the
/// moment it happens and the game never stops to open a file. They play over the voice of the
/// other player instead of cutting it.
class DominoSfx {
  /// Tests have no sound device; they switch this off before building a table.
  static bool silent = false;

  /// Game sounds volume for every table (0 = muted), set from the sound button in a game and
  /// remembered on the phone.
  static double volume = 0.8;

  static bool _mixed = false;
  final Map<String, List<AudioPlayer>> _ready = {};
  final Map<String, int> _turn = {};
  bool enabled = !silent;
  bool _closed = false;

  DominoSfx() {
    if (silent || _mixed || kIsWeb) return;
    _mixed = true;
    unawaited(AudioPlayer.global.setAudioContext(AudioContextConfig(focus: AudioContextConfigFocus.mixWithOthers).build()).catchError((_) {}));
  }

  int _clack = 0;
  int _felt = 0;

  Future<void> play(String name, {double volume = 1}) async {
    if (!enabled || _closed) return;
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
    final v = (volume * DominoSfx.volume).clamp(0.0, 1.0);
    if (v <= 0.01) return;
    final file = name.startsWith(RegExp('tw_|cd_|ds_')) ? 'audio/$name.wav' : 'audio/dom_$name.wav';
    if (kIsWeb) return browserSound(file, v);
    try {
      // two of each, so the same sound twice in a row is not cut off
      final set = _ready[name] ??= [];
      final turn = _turn[name] = ((_turn[name] ?? -1) + 1) % 2;
      if (set.length <= turn) {
        final p = AudioPlayer();
        set.add(p);
        await p.setPlayerMode(PlayerMode.lowLatency);
        await p.setReleaseMode(ReleaseMode.stop);
        await p.setSource(AssetSource(file));
      }
      final p = set[turn < set.length ? turn : 0];
      await p.stop();
      if (_closed) return;
      await p.setVolume(v);
      await p.resume();
    } catch (_) {}
  }

  void dispose() {
    _closed = true;
    for (final set in _ready.values) {
      for (final p in set) {
        unawaited(p.dispose().catchError((_) {}));
      }
    }
    _ready.clear();
  }
}
