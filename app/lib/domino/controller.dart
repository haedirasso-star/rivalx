import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../core/app_state.dart';
import '../core/match_link.dart';
import '../core/nakama.dart';
import '../widgets/common.dart' show shownName;
import 'engine.dart';

/// How a match ended, from this player's side.
class DominoResult {
  const DominoResult({required this.won, required this.reason, required this.scores, this.prize = 0, this.stake = 0});
  final bool? won; // null = no winner (refunded)
  final String reason;
  final List<int> scores;
  final int prize;
  final int stake;
}

/// Two numbers by seat, turned into mine and theirs.
List<int> _mineFirst(dynamic v, int seat) {
  final l = [for (final x in (v as List? ?? const [])) (x as num).toInt()];
  return l.length == 2 && seat == 1 ? [l[1], l[0]] : l;
}

/// A reaction thrown on the table (no text, only animated smileys).
class Emote {
  const Emote(this.seat, this.id);
  final int seat;
  final String id;
}

/// The reactions a player can send, in order on the picker.
const emoteIds = ['laugh', 'cool', 'fire', 'clap', 'think', 'shock', 'angry', 'cry', 'pray', 'strong', 'sleep', 'love'];
const emoteGlyph = {
  'laugh': '😂', 'cool': '😎', 'fire': '🔥', 'clap': '👏', 'think': '🤔', 'shock': '😱',
  'angry': '😡', 'cry': '😭', 'pray': '🙏', 'strong': '💪', 'sleep': '😴', 'love': '😍',
};

/// The table talks to this: the local game against the computer or a server match.
abstract class DominoController extends ChangeNotifier {
  final _emotes = StreamController<Emote>.broadcast();
  Stream<Emote> get emotes => _emotes.stream;
  void showEmote(Emote e) {
    if (!_emotes.isClosed) _emotes.add(e);
  }

  void sendEmote(String id);

  @override
  void dispose() {
    _emotes.close();
    super.dispose();
  }

  DominoView? get view;
  List<String> get names;
  List<String> get avatars;
  bool get online;
  int get stake;
  int get prize;
  DateTime? get deadline; // when the current turn runs out (online)
  Duration get turnTotal;
  bool get waitingForOpponent;
  bool get opponentConnected;
  DominoResult? get result;
  String? get error;

  void play(Move m);
  void draw();
  void nextRound();
  Future<void> leave();

  /// The line to the server (null when playing the computer).
  MatchLink? get link => null;
}

/// You against the computer: free, no UT, three levels.
class LocalDomino extends DominoController {
  LocalDomino({required this.level, required this.target, this.need = 1, required String myName, required String myAvatar})
      : names = [myName, _botNames[level]],
        avatars = [myAvatar, _botAvatars[level]] {
    _start();
  }

  static const _botNames = ['Rookie Bot', 'Pro Bot', 'Master Bot'];
  static const _botAvatars = ['robot', 'robot', 'robot'];

  final int level;
  final int target;
  final int need;
  @override
  final List<String> names;
  @override
  final List<String> avatars;
  final _rnd = Random();
  late DominoEngine _e;
  late DominoBot _bot;
  Timer? _timer;
  DominoResult? _result;
  bool _disposed = false;

  void _start() {
    _e = DominoEngine(target, _rnd, need: need);
    _bot = DominoBot(level, _rnd);
    _result = null;
    _schedule();
  }

  void restart() {
    _timer?.cancel();
    _start();
    notifyListeners();
  }

  @override
  DominoView get view => _e.view(0);
  @override
  bool get online => false;
  @override
  int get stake => 0;
  @override
  int get prize => 0;
  @override
  DateTime? get deadline => null;
  @override
  Duration get turnTotal => const Duration(seconds: 20);
  @override
  bool get waitingForOpponent => false;
  @override
  bool get opponentConnected => true;
  @override
  DominoResult? get result => _result;
  @override
  String? get error => null;

  @override
  void play(Move m) {
    if (_e.play(0, m).isEmpty) _after();
  }

  @override
  void draw() {
    if (_e.draw(0).isEmpty) {
      _bot.notePlayerStuck(_e.ends);
      _after();
    }
  }

  @override
  void nextRound() {
    if (_e.phase != 'round_over') return;
    _e.nextRound();
    _bot.newRound();
    _after();
  }

  DateTime _lastBotEmote = DateTime(2000);

  /// The computer reacts now and then, like a person at the table.
  void _botReact(String id, {double chance = 1}) {
    if (_rnd.nextDouble() > chance) return;
    if (DateTime.now().difference(_lastBotEmote).inSeconds < 6) return;
    _lastBotEmote = DateTime.now();
    Timer(Duration(milliseconds: 500 + _rnd.nextInt(700)), () {
      if (!_disposed) showEmote(Emote(1, id));
    });
  }

  @override
  void sendEmote(String id) {
    showEmote(Emote(0, id));
    if (id == 'laugh' || id == 'cool') _botReact(_rnd.nextBool() ? 'angry' : 'think', chance: 0.5);
    if (id == 'clap' || id == 'love') _botReact('cool', chance: 0.5);
  }

  void _after() {
    if (_disposed) return;
    final last = _e.last;
    if (_e.phase != 'play' && _e.roundWinner == 1) _botReact(_e.phase == 'game_over' ? 'cool' : 'laugh', chance: 0.7);
    if (_e.phase != 'play' && _e.roundWinner == 0) _botReact(_e.phase == 'game_over' ? 'cry' : 'shock', chance: 0.6);
    if (_e.phase == 'play' && last != null && last.kind == 'play' && last.seat == 0 && last.tile?.isDouble == true) _botReact('shock', chance: 0.25);
    if (_e.phase == 'play' && last != null && last.kind == 'pass' && last.seat == 0) _botReact('laugh', chance: 0.4);
    if (_e.phase == 'game_over' && _result == null) {
      _result = DominoResult(won: _e.winner == 0, reason: 'finished', scores: List.of(_e.scores));
    }
    notifyListeners();
    _schedule();
  }

  /// The computer thinks for a moment, like a person would; the player passes automatically.
  void _schedule() {
    _timer?.cancel();
    if (_e.phase != 'play') return;
    if (_e.turn == 0) {
      if (_e.canPass(0)) {
        _timer = Timer(const Duration(milliseconds: 1100), () {
          _bot.notePlayerStuck(_e.ends);
          _e.pass(0);
          _after();
        });
      }
      return;
    }
    final think = _e.first == null ? 900 : 650 + _rnd.nextInt(level == 2 ? 900 : 600);
    _timer = Timer(Duration(milliseconds: think), () {
      if (_e.phase != 'play' || _e.turn != 1) return;
      if (_e.legal(1).isNotEmpty) {
        _e.play(1, _bot.choose(_e, 1));
      } else if (_e.canDraw(1)) {
        _e.draw(1);
      } else {
        _e.pass(1);
      }
      _after();
    });
  }

  @override
  Future<void> leave() async {
    _timer?.cancel();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    super.dispose();
  }
}

/// A UT challenge: the server deals, checks every move and pays the winner.
class OnlineDomino extends DominoController {
  OnlineDomino({required this.app, required this.matchId});
  final AppState app;
  final String matchId;
  @override
  late final MatchLink link = MatchLink(app: app, matchId: matchId, onData: _onData, onGone: _onGone);
  DominoView? _view;

  // my tile lies down the moment I play it; the server's table is the one that counts
  DominoView? _told;
  int _ahead = -1;
  DateTime _aheadAt = DateTime(2000);

  void _take(DominoView v) {
    _told = v;
    if (v.moveNo < _ahead && v.round == _view?.round && DateTime.now().difference(_aheadAt).inMilliseconds < 4000) return;
    _ahead = -1;
    _view = v;
  }

  List<String> _names = ['', ''];
  List<String> _avatars = ['', ''];
  int _stake = 0;
  int _prize = 0;
  DateTime? _deadline;
  Duration _turnTotal = const Duration(seconds: 20);
  bool _started = false;
  List<bool> _connected = [true, true];
  DominoResult? _result;
  String? _error;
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
    switch (d.opCode) {
      case 21:
        final j = d.data;
        _names = [for (final n in (j['names'] as List? ?? const ['', ''])) shownName(n)];
        // dinar games: the platform's players are marked as such
        final bots = (j['bots'] as List?) ?? const [];
        for (var i = 0; i < _names.length && i < bots.length; i++) {
          if (bots[i] == true && !_names[i].startsWith('🤖')) _names[i] = '🤖 ${_names[i]}';
        }
        _avatars = [for (final n in (j['avatars'] as List? ?? const ['', ''])) '$n'];
        _stake = (j['stake'] as num?)?.toInt() ?? 0;
        _prize = (j['prize'] as num?)?.toInt() ?? 0;
        _started = j['started'] == true;
        _connected = [for (final c in (j['connected'] as List? ?? const [true, true])) c == true];
        _turnTotal = Duration(milliseconds: (j['turnMs'] as num?)?.toInt() ?? 20000);
        _deadline = DateTime.now().add(Duration(milliseconds: (j['deadlineIn'] as num?)?.toInt() ?? 0));
        if (_started && j.containsKey('hand')) _take(DominoView.fromJson(j));
        _error = null;
        _notify();
        break;
      case 24:
        final j = d.data;
        final seat = _view?.seat ?? 0;
        final w = (j['winnerSeat'] as num?)?.toInt() ?? -1;
        _result = DominoResult(
          won: w < 0 ? null : w == seat,
          reason: (j['reason'] ?? '') as String,
          scores: _mineFirst(j['scores'], seat),
          prize: (j['prize'] as num?)?.toInt() ?? 0,
          stake: (j['stake'] as num?)?.toInt() ?? 0,
        );
        app.refreshProfile();
        _notify();
        break;
      case 25:
        _error = (d.data['code'] ?? 'error') as String;
        if (_ahead >= 0 && _told != null) {
          _ahead = -1;
          _view = _told; // refused: the tile goes back to the hand
        }
        _notify();
        break;
      case 26:
        final seat = (d.data['seat'] as num?)?.toInt() ?? 0;
        showEmote(Emote(seat, (d.data['id'] ?? '') as String));
        break;
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  DominoView? get view => _view;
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
  bool get waitingForOpponent => !_started;
  @override
  bool get opponentConnected {
    final v = _view;
    if (v == null) return true;
    return _connected.length > v.other ? _connected[v.other] : true;
  }

  @override
  DominoResult? get result => _result;
  @override
  String? get error => _error;

  @override
  void sendEmote(String id) => link.send(26, {'id': id});

  @override
  void play(Move m) {
    if (!link.online) return; // nothing is laid down on a cut line
    link.send(22, m.toJson());
    final next = _view?.after(m);
    if (next == null) return;
    _view = next;
    _ahead = next.moveNo;
    _aheadAt = DateTime.now();
    _notify();
  }

  @override
  void draw() => link.send(23, const {});
  @override
  void nextRound() {} // the server starts the next round by itself

  @override
  Future<void> leave() async {
    await link.leave();
  }

  @override
  void dispose() {
    _disposed = true;
    link.dispose();
    super.dispose();
  }
}
