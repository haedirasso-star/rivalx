import 'dart:async';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/widgets.dart';

import '../domino/sfx.dart';
import 'app_state.dart';
import 'nakama.dart';
import 'voice.dart';

/// One table's line to the server, the same for every game. It sits down again by itself when
/// the network drops, tells the server when the phone goes to the background, and asks how the
/// game ended if it finished meanwhile. A lost line never means a lost game: the server stops
/// the table and waits.
class MatchLink extends ChangeNotifier with WidgetsBindingObserver {
  MatchLink({required this.app, required this.matchId, required this.onData, required this.onGone});
  final AppState app;
  final String matchId;
  final void Function(MatchData d) onData;

  /// The game ended while this phone was away: the result (match_result).
  final void Function(Map<String, dynamic> result) onGone;

  static const opResign = 91, opPhone = 92;

  bool online = false; // at the table now
  bool everOnline = false;
  bool done = false; // the game is over: nothing to reconnect to
  bool _closed = false, _working = false;
  int seat = 0;

  /// For each seat, until when the table waits for that player (null = here).
  List<DateTime?> waits = const [null, null];

  StreamSubscription? _data, _down;
  VoiceChat? _voice;

  /// Talking to the other player; made the first time it is asked for.
  VoiceChat? get voice {
    if (DominoSfx.silent || _closed || app.watching) return null;
    return _voice ??= VoiceChat(app: app, matchId: matchId, me: app.userId)..start();
  }

  bool get rivalAway => waits.length == 2 && waits[1 - seat] != null;
  bool get meAway => waits.length == 2 && waits[seat] != null;

  void connect() {
    WidgetsBinding.instance.addObserver(this);
    _data = app.matchData.listen((d) {
      if (d.matchId != matchId) return;
      final j = d.data;
      if (j['winnerSeat'] != null && j['reason'] != null) {
        done = true;
        notifyListeners();
      } else if (j['waits'] is List) {
        seat = ((j['seat'] as num?)?.toInt() ?? 0).clamp(0, 1);
        waits = [for (final w in j['waits'] as List) (w as num) < 0 ? null : DateTime.now().add(Duration(milliseconds: w.toInt()))];
        notifyListeners();
      }
      onData(d);
    });
    _down = app.socketDown.listen((_) {
      if (_closed || done) return;
      online = false;
      notifyListeners();
      _sit();
    });
    _sit();
  }

  /// Sits at the table, trying again until it works or the game turns out to be over.
  Future<void> _sit() async {
    if (_working || _closed) return;
    if (app.watching) {
      online = everOnline = true;
      return;
    }
    _working = true;
    var tries = 0;
    while (!_closed && !done && !online) {
      try {
        final s = await app.socket();
        await s.joinMatch(matchId);
        online = everOnline = true;
        waits = const [null, null];
        if (!_closed) notifyListeners();
        unawaited(_voice?.lineBack() ?? Future.value());
        break;
      } on NakamaException catch (e) {
        // the server answered, and there is no such table any more
        if (e.code != 14 && await _ended()) break;
      } catch (_) {
        // no network yet
      }
      await Future.delayed(Duration(seconds: tries < 3 ? 1 : 3));
      tries++;
    }
    _working = false;
  }

  Future<bool> _ended() async {
    try {
      final r = await app.rpc('match_result', {'matchId': matchId});
      if (r['over'] != true || _closed || done) return done;
      done = true;
      onGone(r);
      notifyListeners();
      return true;
    } catch (_) {
      return false;
    }
  }

  void send(int op, [Map<String, dynamic> data = const {}]) => app.sendMatch(matchId, op, data);

  void resign() => send(opResign);

  Future<void> leave() async {
    if (!online) return;
    online = false;
    await app.leaveMatch(matchId);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (done || _closed) return;
    // a browser page only says "hidden"
    if (state == AppLifecycleState.paused || (kIsWeb && state == AppLifecycleState.hidden)) send(opPhone, {'away': true});
    if (state == AppLifecycleState.resumed) {
      send(opPhone, {'away': false});
      // a phone that slept often holds a dead line that still looks open
      unawaited(app.checkSocket());
    }
  }

  @override
  void dispose() {
    _closed = true;
    WidgetsBinding.instance.removeObserver(this);
    _data?.cancel();
    _down?.cancel();
    _voice?.dispose();
    super.dispose();
  }
}
