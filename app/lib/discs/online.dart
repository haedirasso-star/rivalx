import 'dart:async';

import '../core/app_state.dart';
import '../core/match_link.dart';

/// The server's dice game: views (op 51), the end (op 54), throws sent as op 52.
class OnlineDiscs {
  OnlineDiscs({required this.app, required this.matchId});
  final AppState app;
  final String matchId;
  final views = StreamController<Map<String, dynamic>>.broadcast();
  final over = StreamController<Map<String, dynamic>>.broadcast();
  bool _disposed = false;

  late final MatchLink link = MatchLink(
    app: app,
    matchId: matchId,
    onData: (d) {
      if (_disposed) return;
      if (d.opCode == 51) views.add(d.data);
      if (d.opCode == 54) over.add(d.data);
    },
    // ended while this phone was away: told in the same terms as a normal end
    onGone: (r) {
      if (_disposed) return;
      final won = r['won'] as bool?;
      over.add({'winnerSeat': won == null ? -1 : (won ? link.seat : 1 - link.seat), 'reason': '${r['reason'] ?? ''}', 'stake': r['stake'] ?? 0, 'prize': r['prize'] ?? 0});
    },
  );

  void connect() => link.connect();
  void roll() => link.send(52);
  Future<void> leave() => link.leave();

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    link.dispose();
    views.close();
    over.close();
  }
}
