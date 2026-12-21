import 'dart:async';

import '../core/app_state.dart';
import '../core/nakama.dart';

/// The server's dice game: views (op 51), the end (op 54), throws sent as op 52.
class OnlineDiscs {
  OnlineDiscs({required this.app, required this.matchId});
  final AppState app;
  final String matchId;
  final views = StreamController<Map<String, dynamic>>.broadcast();
  final over = StreamController<Map<String, dynamic>>.broadcast();
  NakamaSocket? _sock;
  StreamSubscription? _sub, _closed;
  bool _done = false, _disposed = false;

  Future<void> connect() async {
    try {
      final s = await app.socket();
      _sock = s;
      _sub = s.onMatchData.listen((d) {
        if (d.matchId != matchId) return;
        if (d.opCode == 51) views.add(d.data);
        if (d.opCode == 54) {
          _done = true;
          over.add(d.data);
        }
      });
      _closed = s.onClosed.listen((_) => _reconnect());
      await s.joinMatch(matchId);
    } catch (_) {
      Future.delayed(const Duration(seconds: 3), _reconnect);
    }
  }

  Future<void> _reconnect() async {
    if (_disposed || _done) return;
    await _sub?.cancel();
    await _closed?.cancel();
    await connect();
  }

  void roll() => _sock?.sendMatchData(matchId, 52, const {});

  Future<void> leave() async => _sock?.leaveMatch(matchId);

  void dispose() {
    _disposed = true;
    _sub?.cancel();
    _closed?.cancel();
    views.close();
    over.close();
  }
}
