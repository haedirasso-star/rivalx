import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../core/app_state.dart';
import '../core/match_link.dart';
import '../core/nakama.dart';
import '../widgets/common.dart' show shownName;
import '../domino/controller.dart' show Emote, DominoResult;
import 'engine.dart';

/// The tawla table talks to this: a game against the computer or a server match.
abstract class TawlaController extends ChangeNotifier {
  final _emotes = StreamController<Emote>.broadcast();
  Stream<Emote> get emotes => _emotes.stream;
  void showEmote(Emote e) {
    if (!_emotes.isClosed) _emotes.add(e);
  }

  TawlaView? get view;
  List<String> get names;
  List<String> get avatars;
  bool get online;
  int get stake => 0;
  int get prize;
  DateTime? get deadline;
  Duration get turnTotal;
  bool get opponentConnected;
  DominoResult? get result;

  void roll();
  void move(int from, int to);
  void done();
  void undo();
  void nextGame();
  void sendEmote(String id);
  Future<void> leave();

  /// The line to the server (null when playing the computer).
  MatchLink? get link => null;

  @override
  void dispose() {
    _emotes.close();
    super.dispose();
  }
}

/// You against the computer: free, three levels.
class LocalTawla extends TawlaController {
  LocalTawla({required this.level, required this.target, required String myName, required String myAvatar})
      : names = [myName, const ['Rookie Bot', 'Pro Bot', 'Master Bot'][level]],
        avatars = [myAvatar, 'robot'] {
    _start();
  }

  final int level;
  List<TwMove> _pending = [];
  bool _thinking = false;
  final int target;
  @override
  final List<String> names;
  @override
  final List<String> avatars;
  final _rnd = Random();
  late TawlaEngine _e;
  Timer? _timer;
  DominoResult? _result;
  bool _disposed = false;

  void _start() {
    _e = TawlaEngine(target, _rnd);
    _result = null;
    _schedule();
  }

  void restart() {
    _pending.clear();
    _timer?.cancel();
    _start();
    notifyListeners();
  }

  @override
  TawlaView get view => _e.view(0);
  @override
  bool get online => false;
  @override
  int get prize => 0;
  @override
  DateTime? get deadline => null;
  @override
  Duration get turnTotal => const Duration(seconds: 30);
  @override
  bool get opponentConnected => true;
  @override
  DominoResult? get result => _result;

  @override
  void roll() {
    if (_e.roll(0).isEmpty) _after();
  }

  @override
  void move(int from, int to) {
    if (_e.move(0, from, to).isEmpty) _after();
  }

  @override
  void done() {
    if (_e.done(0).isEmpty) _after();
  }

  @override
  void undo() {
    if (_e.undo(0).isEmpty) _after();
  }

  @override
  void nextGame() {
    _e.nextGame();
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
    if (l != null && l.kind == 'move' && l.hit) _react(l.seat == 1 ? 'laugh' : 'angry', 0.5);
    if (l != null && l.kind == 'roll' && l.seat == 1 && l.dice.length == 2 && l.dice[0] == l.dice[1]) _react('fire', 0.4);
    if (_e.phase == 'game_over' && _result == null) {
      _result = DominoResult(won: _e.winner == 0, reason: 'finished', scores: List.of(_e.scores));
      _react(_e.winner == 1 ? 'cool' : 'cry', 0.8);
    }
    notifyListeners();
    _schedule();
  }

  /// The computer rolls, thinks, then moves one checker at a time so the player can follow.
  void _schedule() {
    _timer?.cancel();
    if (_e.turn != 1) return;
    if (_e.phase == 'confirm') {
      _timer = Timer(const Duration(milliseconds: 450), () {
        _e.done(1);
        _after();
      });
    } else if (_e.phase == 'roll') {
      _timer = Timer(const Duration(milliseconds: 900), () {
        _e.roll(1);
        _after();
      });
    } else if (_e.phase == 'move') {
      if (_pending.isNotEmpty) {
        final m = _pending.removeAt(0);
        _timer = Timer(Duration(milliseconds: 650 + _rnd.nextInt(350)), () {
          if (_e.move(1, m.from, m.to).isNotEmpty) _pending.clear(); // replan if anything changed
          _after();
        });
        return;
      }
      if (_thinking) return;
      _thinking = true;
      // the whole turn is planned once, away from the screen's thread so nothing stutters
      final started = DateTime.now();
      // only the engine and the level travel to the background (never this controller)
      // if the background is not available, think on the spot rather than freeze
      compute(_planTurn, (_e, level)).catchError((Object _) => _e.botPlan(1, level)).then((plan) async {
        _thinking = false;
        if (_disposed || _e.turn != 1 || _e.phase != 'move') return;
        final waited = DateTime.now().difference(started).inMilliseconds;
        if (waited < 500) await Future.delayed(Duration(milliseconds: 500 - waited));
        if (_disposed) return;
        _pending = List.of(plan);
        if (_pending.isNotEmpty) _schedule();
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

/// A UT challenge: the server rolls, checks every move and pays the winner.
class OnlineTawla extends TawlaController {
  OnlineTawla({required this.app, required this.matchId});
  final AppState app;
  final String matchId;
  @override
  late final MatchLink link = MatchLink(app: app, matchId: matchId, onData: _onData, onGone: _onGone);
  TawlaView? _view;

  // My own moves show the moment I make them; the server checks each one and its table is the one
  // that counts. [_ahead]: up to which move the screen ran ahead of the server.
  TawlaView? _told; // the server's last word
  int _ahead = -1;
  DateTime _aheadAt = DateTime(2000);

  void _show(TawlaView? next) {
    if (next == null) return;
    _view = next;
    _ahead = next.moveNo;
    _aheadAt = DateTime.now();
    _notify();
  }

  void _take(TawlaView v) {
    _told = v;
    // still on its way to what is already on the screen
    if (v.moveNo < _ahead && DateTime.now().difference(_aheadAt).inMilliseconds < 4000) return;
    _ahead = -1;
    _view = v;
  }

  List<String> _names = ['', ''];
  List<String> _avatars = ['', ''];
  int _stake = 0;
  int _prize = 0;
  DateTime? _deadline;
  Duration _turnTotal = const Duration(seconds: 30);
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
      case 31:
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
        _turnTotal = Duration(milliseconds: (j['turnMs'] as num?)?.toInt() ?? 30000);
        _deadline = DateTime.now().add(Duration(milliseconds: (j['deadlineIn'] as num?)?.toInt() ?? 0));
        if (j['started'] == true && j.containsKey('mine')) _take(TawlaView.fromJson(j));
        _notify();
        break;
      case 34:
        final seat = _view?.seat ?? 0;
        final w = (j['winnerSeat'] as num?)?.toInt() ?? -1;
        _result = DominoResult(
          won: w < 0 ? null : w == seat,
          reason: (j['reason'] ?? '') as String,
          scores: () {
            final l = [for (final s in (j['scores'] as List? ?? const [])) (s as num).toInt()];
            return l.length == 2 && seat == 1 ? [l[1], l[0]] : l;
          }(),
          prize: (j['prize'] as num?)?.toInt() ?? 0,
          stake: (j['stake'] as num?)?.toInt() ?? 0,
        );
        app.refreshProfile();
        _notify();
        break;
      case 35: // refused: back to the table as the server has it
        if (_ahead >= 0 && _told != null) {
          _ahead = -1;
          _view = _told;
          _notify();
        }
        break;
      case 36:
        showEmote(Emote((j['seat'] as num?)?.toInt() ?? 0, (j['id'] ?? '') as String));
        break;
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  TawlaView? get view => _view;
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
  void roll() => link.send(32, const {});
  @override
  void move(int from, int to) {
    if (!link.online) return; // nothing moves on a cut line
    link.send(33, {'from': from, 'to': to});
    _show(_view?.after(from, to));
  }

  @override
  void done() {
    if (!link.online) return;
    link.send(37, const {});
    _show(_view?.passed());
  }

  @override
  void undo() => link.send(38, const {});
  @override
  void nextGame() {}
  @override
  void sendEmote(String id) => link.send(36, {'id': id});

  @override
  Future<void> leave() async => link.leave();

  @override
  void dispose() {
    _disposed = true;
    link.dispose();
    super.dispose();
  }
}

/// Runs in the background: the computer's whole turn for a copy of the game.
List<TwMove> _planTurn((TawlaEngine, int) job) => job.$1.botPlan(1, job.$2);
