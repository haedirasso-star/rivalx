import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../core/app_state.dart';
import '../core/match_link.dart';
import '../core/nakama.dart';
import '../widgets/common.dart' show shownName;
import '../domino/controller.dart' show Emote, DominoResult;
import 'engine.dart';

/// The card table talks to this: a game against the computer or a server match.
abstract class CardsController extends ChangeNotifier {
  final _emotes = StreamController<Emote>.broadcast();
  Stream<Emote> get emotes => _emotes.stream;
  void showEmote(Emote e) {
    if (!_emotes.isClosed) _emotes.add(e);
  }

  final _errors = StreamController<String>.broadcast();
  Stream<String> get errors => _errors.stream;
  void showError(String code) {
    if (!_errors.isClosed) _errors.add(code);
  }

  CardView? get view;
  List<String> get names;
  List<String> get avatars;
  bool get online;
  int get stake => 0;
  int get prize;
  DateTime? get deadline;
  Duration get turnTotal;
  bool get opponentConnected;
  DominoResult? get result;

  /// Sends one action: {a: draw | take | open | meld | add | swap | discard | declare, ...}.
  void act(Map<String, dynamic> action);
  void nextRound();
  void sendEmote(String id);
  Future<void> leave();

  /// The line to the server (null when playing the computer).
  MatchLink? get link => null;

  @override
  void dispose() {
    _emotes.close();
    _errors.close();
    super.dispose();
  }
}

/// You against the computer: free, three levels.
class LocalCards extends CardsController {
  LocalCards({required this.variant, required this.need, required this.level, required String myName, required String myAvatar})
      : names = [myName, const ['Rookie Bot', 'Pro Bot', 'Master Bot'][level]],
        avatars = [myAvatar, 'robot'] {
    _start();
  }

  final String variant;
  final int need;
  final int level;
  @override
  final List<String> names;
  @override
  final List<String> avatars;
  final _rnd = Random();
  late CardsEngine _e;
  Timer? _timer;
  DominoResult? _result;
  bool _disposed = false;
  CardView? _view;

  void _start() {
    _e = CardsEngine(variant, need, _rnd);
    _result = null;
    _view = _e.view(0);
    _schedule();
  }

  void restart() {
    _timer?.cancel();
    _start();
    notifyListeners();
  }

  @override
  CardView? get view => _view;
  @override
  bool get online => false;
  @override
  int get prize => 0;
  @override
  DateTime? get deadline => null;
  @override
  Duration get turnTotal => const Duration(seconds: 45);
  @override
  bool get opponentConnected => true;
  @override
  DominoResult? get result => _result;

  @override
  void act(Map<String, dynamic> a) {
    final err = applyAction(_e, 0, a);
    if (err.isNotEmpty) {
      showError(err);
      return;
    }
    _after();
  }

  @override
  void nextRound() {
    _e.nextRound();
    _after();
  }

  DateTime _lastReact = DateTime(2000);
  void _react(String id, double chance) {
    if (_rnd.nextDouble() > chance || DateTime.now().difference(_lastReact).inSeconds < 6) return;
    _lastReact = DateTime.now();
    Timer(Duration(milliseconds: 400 + _rnd.nextInt(600)), () {
      if (!_disposed) showEmote(Emote(1, id));
    });
  }

  @override
  void sendEmote(String id) {
    showEmote(Emote(0, id));
    if (id == 'laugh' || id == 'cool') _react(_rnd.nextBool() ? 'angry' : 'think', 0.5);
  }

  void _after() {
    if (_disposed) return;
    final l = _e.last;
    if (l != null && l.seat == 1 && l.kind == 'open') _react('cool', 0.5);
    if (l != null && l.seat == 1 && l.kind == 'take') _react('think', 0.2);
    if (_e.phase == 'round_over' || _e.phase == 'game_over') _react(_e.roundWinner == 1 ? 'laugh' : 'cry', 0.5);
    if (_e.phase == 'match_over' && _result == null) {
      _result = DominoResult(won: _e.winner == 0, reason: 'finished', scores: List.of(_e.wins));
      _react(_e.winner == 1 ? 'cool' : 'cry', 0.8);
    }
    _view = _e.view(0);
    notifyListeners();
    _schedule();
  }

  /// The computer draws, thinks, then plays so the player can follow.
  void _schedule() {
    _timer?.cancel();
    if (_e.turn != 1) return;
    if (_e.phase == 'draw') {
      _timer = Timer(Duration(milliseconds: 700 + _rnd.nextInt(400)), () {
        _e.botDraw(1, level + 1);
        _after();
      });
    } else if (_e.phase == 'play') {
      _timer = Timer(Duration(milliseconds: 900 + _rnd.nextInt(700)), () {
        _e.botPlay(1, level + 1);
        _after();
      });
    }
  }

  @override
  Future<void> leave() async => _timer?.cancel();

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    super.dispose();
  }
}

List<int> _list(dynamic v) => [for (final x in (v as List? ?? const [])) (x as num).toInt()];

/// Applies an action map to a local engine (same shape the server reads).
String applyAction(CardsEngine e, int seat, Map<String, dynamic> a) {
  final card = (a['card'] as num?)?.toInt() ?? -1;
  switch (a['a']) {
    case 'draw':
      return e.draw(seat);
    case 'take':
      return e.takeDiscard(seat);
    case 'open':
      return e.open(seat, [for (final g in (a['melds'] as List? ?? const [])) _list(g)]);
    case 'meld':
      return e.meld(seat, _list(a['cards']));
    case 'add':
      return e.add(seat, (a['meld'] as num?)?.toInt() ?? -1, _list(a['cards']));
    case 'swap':
      return e.swap(seat, (a['meld'] as num?)?.toInt() ?? -1, card);
    case 'discard':
      return e.discardCard(seat, card);
    case 'declare':
      return e.declare(seat, card);
  }
  return 'unknown';
}

/// A UT challenge: the server deals, keeps the hands secret, checks every action and pays.
class OnlineCards extends CardsController {
  OnlineCards({required this.app, required this.matchId});
  final AppState app;
  final String matchId;
  @override
  late final MatchLink link = MatchLink(app: app, matchId: matchId, onData: _onData, onGone: _onGone);
  CardView? _view;
  List<String> _names = ['', ''];
  List<String> _avatars = ['', ''];
  int _stake = 0;
  int _prize = 0;
  DateTime? _deadline;
  Duration _turnTotal = const Duration(seconds: 45);
  List<bool> _connected = [true, true];
  DominoResult? _result;
  bool _disposed = false;

  void connect() => link.connect();

  /// The game ended while this phone was away.
  void _onGone(Map<String, dynamic> r) {
    _result = DominoResult(
      won: r['won'] as bool?,
      reason: '${r['reason'] ?? ''}',
      scores: const [],
      prize: (r['prize'] as num?)?.toInt() ?? 0,
      stake: (r['stake'] as num?)?.toInt() ?? 0,
    );
    app.refreshProfile();
    _notify();
  }

  void _onData(MatchData d) {
    final j = d.data;
    switch (d.opCode) {
      case 41:
        _names = [for (final n in (j['names'] as List? ?? const ['', ''])) shownName(n)];
        // dinar games: the platform's players are marked as such
        final bots = (j['bots'] as List?) ?? const [];
        for (var i = 0; i < _names.length && i < bots.length; i++) {
          if (bots[i] == true && !_names[i].startsWith('🤖')) _names[i] = '🤖 ${_names[i]}';
        }
        _avatars = [for (final n in (j['avatars'] as List? ?? const ['', ''])) '$n'];
        _stake = (j['stake'] as num?)?.toInt() ?? 0;
        _prize = (j['prize'] as num?)?.toInt() ?? 0;
        _connected = [for (final c in (j['connected'] as List? ?? const [true, true])) c == true];
        _turnTotal = Duration(milliseconds: (j['turnMs'] as num?)?.toInt() ?? 45000);
        _deadline = DateTime.now().add(Duration(milliseconds: (j['deadlineIn'] as num?)?.toInt() ?? 0));
        if (j['started'] == true && j.containsKey('hand')) _view = CardView.fromJson(j);
        _notify();
        break;
      case 44:
        final seat = _view?.seat ?? 0;
        final w = (j['winnerSeat'] as num?)?.toInt() ?? -1;
        final wins = _list(j['wins'] ?? const [0, 0]);
        _result = DominoResult(
          won: w < 0 ? null : w == seat,
          reason: (j['reason'] ?? '') as String,
          scores: wins.length == 2 ? [wins[seat], wins[1 - seat]] : const [0, 0],
          prize: (j['prize'] as num?)?.toInt() ?? 0,
          stake: (j['stake'] as num?)?.toInt() ?? 0,
        );
        app.refreshProfile();
        _notify();
        break;
      case 45:
        showError('${j['code'] ?? ''}');
        break;
      case 46:
        showEmote(Emote((j['seat'] as num?)?.toInt() ?? 0, (j['id'] ?? '') as String));
        break;
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  CardView? get view => _view;
  @override
  List<String> get names => _names;
  @override
  List<String> get avatars => _avatars;
  @override
  bool get online => true;
  @override
  int get stake => _stake;
  @override
  int get prize => _prize;
  @override
  DateTime? get deadline => _deadline;
  @override
  Duration get turnTotal => _turnTotal;
  @override
  bool get opponentConnected {
    final v = _view;
    if (v == null) return true;
    return _connected.length > v.other ? _connected[v.other] : true;
  }

  @override
  DominoResult? get result => _result;

  @override
  void act(Map<String, dynamic> a) => link.send(42, a);
  @override
  void nextRound() {}
  @override
  void sendEmote(String id) => link.send(46, {'id': id});

  @override
  Future<void> leave() async => link.leave();

  @override
  void dispose() {
    _disposed = true;
    link.dispose();
    super.dispose();
  }
}
