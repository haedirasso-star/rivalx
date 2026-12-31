import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/baked.dart';
import '../widgets/game_audio.dart';
import '../widgets/table_kit.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/controller.dart' show Emote, emoteIds, emoteGlyph;
import '../domino/sfx.dart';
import '../widgets/common.dart';
import '../widgets/match_end.dart';
import '../widgets/media.dart' show LiveDot;
import 'card_face.dart';
import 'controller.dart';
import 'engine.dart';
import 'hand.dart';

const _feltHi = Color(0xFF2768BF);
const _feltLo = Color(0xFF0A2754);
const _goldLine = Color(0xFFD4A64A);

/// The card table (51 or Konkan): the opponent, the melds on the felt, the stock and discard
/// piles, and your hand.
class CardsTableScreen extends StatefulWidget {
  const CardsTableScreen({super.key, required this.controller, this.onPlayAgain});
  final CardsController controller;
  final VoidCallback? onPlayAgain;
  @override
  State<CardsTableScreen> createState() => _CardsTableScreenState();
}

class _CardsTableScreenState extends State<CardsTableScreen> {
  final _sfx = DominoSfx();
  CardView? _prev;
  String? _banner;
  Timer? _bannerTimer;
  Timer? _clock;
  StreamSubscription<Emote>? _emoteSub;
  StreamSubscription<String>? _errSub;
  final List<(int, int, String)> _bubbles = [];
  int _bubbleSeq = 0;
  DateTime _lastEmote = DateTime(2000);
  int _lastTick = -1;

  // my hand as I arranged it, and the cards I picked
  List<int> _order = [];
  final Set<int> _sel = {};
  bool _bySuit = true;
  int _declareCard = -1; // Konkan: a discard that completes the hand
  int _fresh = -1; // the card I just drew
  int _declareFor = -1;

  // what I did a moment ago and the server has not confirmed yet: shown at once
  final Set<int> _gone = {};
  int? _coming; // a card on its way to me ([cardOnItsWay], or the one taken from the pile)
  Timer? _unsure;
  final _hand = GlobalKey<HandViewState>();
  final _stockKey = GlobalKey(), _pileKey = GlobalKey(), _feltKey = GlobalKey(), _mineKey = GlobalKey();
  final Map<int, GlobalKey> _meldKeys = {};
  final _aim = ValueNotifier<int?>(null); // the meld under the held card, -1 the discard pile

  CardsController get c => widget.controller;

  bool get _busy => _coming != null || _gone.isNotEmpty;

  Offset? _middle(GlobalKey k) {
    final b = k.currentContext?.findRenderObject();
    return b is RenderBox && b.hasSize ? b.localToGlobal(b.size.center(Offset.zero)) : null;
  }

  /// Plays these cards on the screen now; the server's answer confirms it or brings them back.
  void _play(List<int> ids, Offset? at, double width) {
    for (final id in ids) {
      if (at != null) _hand.currentState?.leaveTo(id, at, width);
    }
    setState(() => _gone.addAll(ids));
    _waitForAnswer();
  }

  void _waitForAnswer() {
    _unsure?.cancel();
    _unsure = Timer(const Duration(seconds: 6), _takeBack);
  }

  void _takeBack() {
    _unsure?.cancel();
    if (!mounted) return;
    _hand.currentState?.refused();
    setState(() {
      _gone.clear();
      _coming = null;
    });
  }

  @override
  void initState() {
    super.initState();
    c.addListener(_onChange);
    _emoteSub = c.emotes.listen(_onEmote);
    _errSub = c.errors.listen(_onError);
    _clock = Timer.periodic(const Duration(milliseconds: 250), (_) => _tickClock());
    GameOrientation.enter();
    WidgetsBinding.instance.addPostFrameCallback((_) => _onChange());
  }

  @override
  void dispose() {
    GameOrientation.leave();
    c.removeListener(_onChange);
    _emoteSub?.cancel();
    _errSub?.cancel();
    _clock?.cancel();
    _bannerTimer?.cancel();
    _unsure?.cancel();
    _aim.dispose();
    _sfx.dispose();
    super.dispose();
  }

  void _say(String text, {int ms = 1500}) {
    _bannerTimer?.cancel();
    setState(() => _banner = text);
    _bannerTimer = Timer(Duration(milliseconds: ms), () {
      if (mounted) setState(() => _banner = null);
    });
  }

  void _onError(String code) {
    if (!mounted) return;
    final s = context.s;
    final key = 'cd_err_$code';
    final text = s.t(key);
    HapticFeedback.heavyImpact();
    _takeBack();
    _say(text == key ? s.t('cd_err_generic') : text, ms: 2200);
  }

  void _syncHand(CardView v) {
    final hand = v.hand.toSet();
    _order = [for (final id in _order) if (hand.contains(id)) id];
    final have = _order.toSet();
    final fresh = [for (final id in v.hand) if (!have.contains(id)) id];
    if (_order.isNotEmpty && fresh.length == 1 && v.myTurn) _fresh = fresh.first;
    if (!v.myTurn) _fresh = -1;
    if (_order.isEmpty) {
      _order = _sorted(fresh);
    } else {
      _order.addAll(fresh);
    }
    _sel.removeWhere((id) => !hand.contains(id));
  }

  List<int> _sorted(List<int> ids) {
    int key(int id) {
      if (cdIsJoker(id)) return 1000 + id;
      final r = cdRank(id) == 1 ? 14 : cdRank(id);
      return _bySuit ? cdSuit(id) * 20 + r : r * 4 + cdSuit(id);
    }

    return [...ids]..sort((a, b) => key(a) - key(b));
  }

  /// Puts the cards that already form melds first, each group together, then the rest.
  void _arrange() {
    final v = c.view;
    if (v == null) return;
    HapticFeedback.selectionClick();
    final groups = cdBestGroups(_order);
    final used = groups.expand((g) => g).toSet();
    setState(() {
      _bySuit = !_bySuit;
      _order = [
        for (final g in groups) ...(cdCheck(g)?.cards ?? g),
        ..._sorted([for (final id in _order) if (!used.contains(id)) id]),
      ];
    });
  }

  void _onChange() {
    if (!mounted) return;
    final s = context.s;
    final v = c.view;
    final p = _prev;
    if (v != null) {
      _syncHand(v);
      if (v.isKonkan && v.myTurn && v.phase == 'play' && _declareFor != v.moveNo) {
        _declareFor = v.moveNo;
        _declareCard = -1;
        for (final id in v.hand) {
          if (cdDeadwood([...v.hand]..remove(id)) == 0) {
            _declareCard = id;
            break;
          }
        }
      }
      if (!v.myTurn) _declareCard = -1;
    }
    if (v != null && p != null && v.moveNo != p.moveNo) {
      _coming = null;
      if (v.roundNo != p.roundNo || v.gameNo != p.gameNo) _gone.clear();
      _gone.removeWhere((id) => !v.hand.contains(id));
      if (_gone.isEmpty) _unsure?.cancel();
      _hand.currentState?.landed();
      final l = v.last;
      final mine = l != null && l.seat == v.seat;
      if (v.roundNo != p.roundNo || v.gameNo != p.gameNo) {
        _sfx.play('cd_shuffle');
        if (v.gameNo != p.gameNo) _say('${s.t('tw_game')} ${v.gameNo}');
      } else if (l != null) {
        switch (l.kind) {
          case 'draw':
            _sfx.play('cd_draw');
          case 'take':
            _sfx.play('cd_draw');
            if (!mine) _say(s.t('cd_they_took'));
          case 'discard':
            _sfx.play('cd_place');
          case 'open':
            _sfx.play('cd_meld');
            HapticFeedback.mediumImpact();
            if (!mine) _say(s.t('cd_they_opened'));
          case 'meld':
          case 'add':
          case 'swap':
            _sfx.play('cd_meld');
          case 'declare':
            _sfx.play('cd_meld');
            _say(mine ? s.t('cd_konkan') : '${c.names[l.seat]}: ${s.t('cd_konkan')}', ms: 2200);
        }
      }
      if (v.myTurn && !p.myTurn) HapticFeedback.selectionClick();
      if (!p.roundEnded && v.roundEnded) _sfx.play('round');
    }
    _prev = v;
    setState(() {});
  }

  void _tickClock() {
    final d = c.deadline;
    final v = c.view;
    if (d == null || v == null || !v.myTurn || (c.link?.rivalAway ?? false)) return;
    final sec = (d.difference(DateTime.now()).inMilliseconds / 1000).ceil();
    if (sec <= 5 && sec >= 1 && sec != _lastTick) {
      _lastTick = sec;
      _sfx.play('tick', volume: 0.6);
    }
  }

  void _onEmote(Emote e) {
    if (!mounted) return;
    final b = (++_bubbleSeq, e.seat, e.id);
    setState(() => _bubbles.add(b));
    Timer(const Duration(milliseconds: 2600), () {
      if (mounted) setState(() => _bubbles.remove(b));
    });
  }

  // ------------------------------------------------------------ actions

  void _tapCard(int id) {
    final v = c.view;
    if (v == null) return;
    HapticFeedback.selectionClick();
    setState(() => _sel.contains(id) ? _sel.remove(id) : _sel.add(id));
  }

  void _draw() {
    final v = c.view;
    if (v == null || !v.myTurn || v.phase != 'draw') return;
    if (_busy) return;
    HapticFeedback.lightImpact();
    setState(() => _coming = cardOnItsWay);
    _waitForAnswer();
    c.act({'a': 'draw'});
  }

  void _take() {
    final v = c.view;
    if (v == null || !v.myTurn || v.phase != 'draw' || v.topDiscard == null) return;
    if (_busy) return;
    HapticFeedback.lightImpact();
    setState(() => _coming = v.topDiscard);
    _waitForAnswer();
    c.act({'a': 'take'});
  }

  void _discard(int id) {
    final v = c.view;
    if (v == null || !v.myTurn || v.phase != 'play') return;
    if (_busy) return;
    HapticFeedback.lightImpact();
    _sel.remove(id);
    _play([id], _middle(_pileKey), 52);
    if (v.isKonkan && id == _declareCard) {
      c.act({'a': 'declare', 'card': id});
    } else {
      c.act({'a': 'discard', 'card': id});
    }
  }

  void _declare() {
    if (_declareCard < 0 || _busy) return;
    HapticFeedback.heavyImpact();
    _play([_declareCard], _middle(_pileKey), 52);
    c.act({'a': 'declare', 'card': _declareCard});
  }

  bool _onMeld(int index, List<int> ids) {
    final v = c.view;
    if (v == null || !v.myTurn || v.phase != 'play' || v.isKonkan || ids.isEmpty || _busy) return false;
    final m = v.melds[index];
    final Map<String, dynamic> move;
    if (cdCheck([...m.cards, ...ids]) != null) {
      move = {'a': 'add', 'meld': index, 'cards': ids};
    } else if (ids.length == 1 && m.cards.any(cdIsJoker)) {
      move = {'a': 'swap', 'meld': index, 'card': ids.first};
    } else {
      _onError('does_not_fit');
      return false;
    }
    _sel.removeAll(ids);
    _play(ids, _middle(_meldKeys[index] ?? _feltKey), 34);
    c.act(move);
    return true;
  }

  /// What is under a card held over the table: a meld it may join, else the discard pile (-1).
  int? _under(Offset at) {
    final v = c.view;
    if (v == null || !v.myTurn || v.phase != 'play' || _busy) return null;
    if (v.opened[0] && !v.isKonkan) {
      for (var i = 0; i < v.melds.length; i++) {
        final b = _meldKeys[i]?.currentContext?.findRenderObject();
        if (b is RenderBox && b.hasSize && (Offset.zero & b.size).inflate(8).contains(b.globalToLocal(at))) return i;
      }
    }
    return -1;
  }

  bool _onThrow(int id, Offset at) {
    final to = _under(at);
    if (to == null) return false;
    if (to >= 0) return _onMeld(to, _sel.contains(id) ? _selOrdered : [id]);
    if (c.view!.taken >= 0) {
      _onError('must_use_taken');
      return false;
    }
    _discard(id);
    return true;
  }

  List<int> get _selOrdered => [for (final id in _order) if (_sel.contains(id)) id];

  /// The picked cards split into whole melds, or null when some of them belong to none.
  (List<List<int>>, int)? _split(List<int> ids) {
    if (ids.length < 3) return null;
    final b = cdBest(ids, -1, byHand: true);
    if (b.pts != cdSum(ids)) return null;
    final groups = cdPick(ids, b.melds);
    var pts = 0;
    for (final g in groups) {
      final ok = cdCheck(g);
      if (ok == null) return null;
      pts += ok.pts;
    }
    return (groups, pts);
  }

  /// Lays down exactly the cards the player picked: one meld or several at once.
  void _layDown() {
    final v = c.view;
    final split = _split(_selOrdered);
    if (v == null || _busy) return;
    if (split == null) return _onError('bad_meld');
    HapticFeedback.mediumImpact();
    _play(_selOrdered, _middle(_mineKey) ?? _middle(_feltKey), 34);
    setState(_sel.clear);
    if (!v.opened[0]) {
      c.act({'a': 'open', 'melds': split.$1});
    } else {
      for (final g in split.$1) {
        c.act({'a': 'meld', 'cards': g});
      }
    }
  }

  /// Lifts the cards of the best lay-down without playing them: the player drops any he wants
  /// to keep, then lays the rest.
  void _suggest() {
    final v = c.view;
    if (v == null) return;
    final must = v.taken >= 0 ? (cdIsJoker(v.taken) ? 52 : cdKey(v.taken)) : -1;
    HapticFeedback.selectionClick();
    setState(() => _sel
      ..clear()
      ..addAll(cdPick(_order, cdBest(_order, must).melds).expand((g) => g)));
  }

  (String, int) _best = ('', 0);
  int _bestPts(CardView v) {
    final must = v.taken >= 0 ? (cdIsJoker(v.taken) ? 52 : cdKey(v.taken)) : -1;
    final k = '$must|$_order';
    if (_best.$1 != k) _best = (k, cdBest(_order, must).pts);
    return _best.$2;
  }

  Future<void> _pickEmote() async {
    final id = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: RxDark.surface,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: GridView.count(
            crossAxisCount: 6,
            shrinkWrap: true,
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            children: [
              for (final id in emoteIds)
                GestureDetector(
                  onTap: () => Navigator.pop(ctx, id),
                  child: Container(
                    decoration: BoxDecoration(color: RxDark.surface2, borderRadius: BorderRadius.circular(16)),
                    alignment: Alignment.center,
                    child: Text(emoteGlyph[id]!, style: const TextStyle(fontSize: 30)),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    if (id == null || DateTime.now().difference(_lastEmote).inMilliseconds < 2000) return;
    _lastEmote = DateTime.now();
    c.sendEmote(id);
  }

  Future<bool> _confirmLeave() async {
    final link = c.link;
    if (c.result != null || link == null || (c.view?.spectator ?? false)) return true;
    return askToLeave(context, link);
  }

  Future<void> _back() async {
    if (await _confirmLeave()) {
      await c.leave();
      if (mounted) Navigator.of(context).pop();
    }
  }

  // ------------------------------------------------------------ layout



  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        backgroundColor: const Color(0xFF07152E),
        body: Stack(children: [
          const Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(center: Alignment(0, -0.3), radius: 1.2, colors: [Color(0xFF123A75), Color(0xFF050E20)]),
              ),
            ),
          ),
          SafeArea(
            child: LayoutBuilder(builder: (context, box) {
              final title = Text(v == null ? s.t('game_cards51') : (v.isKonkan ? s.t('cd_konkan_name') : s.t('cd_51_name')), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.display(box.maxWidth > box.maxHeight ? 17 : 20));
              final pills = <Widget>[
                if (v != null) _Pill(text: v.need > 1 ? '${s.t('tw_game')} ${v.gameNo} · ${v.wins[0]}-${v.wins[1]}' : '${s.t('cd_round')} ${v.roundNo}', color: RxDark.bone),
                if (c.online) StakePlate(stake: c.stake, prize: c.prize, wide: true) else _Pill(text: s.t('dom_practice'), color: RxDark.win),
              ];
              final table = v == null
                  ? Center(child: Text(s.t('dom_waiting'), style: RxTextDark.body(15, weight: FontWeight.w700)))
                  : Padding(padding: const EdgeInsets.fromLTRB(8, 2, 8, 4), child: _table(v, wide: box.maxWidth > box.maxHeight));
              if (box.maxWidth > box.maxHeight) {
                // sideways: the table with the players and buttons beside it, and the hand over
                // the whole width at the bottom edge, where the thumbs are
                final side = (box.maxWidth * 0.32).clamp(284.0, 330.0);
                return Column(children: [
                  Expanded(
                    child: Row(children: [
                      Expanded(child: table),
                      SizedBox(
                        width: side,
                        child: LayoutBuilder(
                          builder: (context, room) => FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.topCenter,
                            child: SizedBox(
                              width: side,
                              height: math.max(room.maxHeight, 268),
                              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                                Row(children: [
                                  IconButton(onPressed: _back, icon: const BackButtonIcon(), color: RxDark.bone),
                                  Expanded(child: title),
                                  GameAudioBar(link: c.link),
                                ]),
                                Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Wrap(spacing: 6, runSpacing: 4, children: pills)),
                                if (v != null) _Strip(c: c, seat: v.other, view: v, compact: true),
                                const Spacer(),
                                if (v != null) _bottomBar(v, compact: true),
                                const SizedBox(height: 4),
                              ]),
                            ),
                          ),
                        ),
                      ),
                    ]),
                  ),
                  if (v != null) _handArea(v, cardHeight: (box.maxHeight * .27).clamp(78.0, 124.0)),
                ]);
              }
              return Column(children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 4, 12, 0),
                  child: Row(children: [
                    IconButton(onPressed: _back, icon: const BackButtonIcon(), color: RxDark.bone),
                    Flexible(child: title),
                    const Spacer(),
                    GameAudioBar(link: c.link),
                    const SizedBox(width: 6),
                    ...[for (final p in pills) Padding(padding: const EdgeInsetsDirectional.only(start: 6), child: p)],
                  ]),
                ),
                if (v != null) _Strip(c: c, seat: v.other, view: v),
                Expanded(child: table),
                if (v != null) _handArea(v),
                if (v != null) _bottomBar(v),
                const SizedBox(height: 6),
              ]);
            }),
          ),
          if (v != null && v.spectator)
            Positioned(top: MediaQuery.of(context).padding.top + 8, left: 0, right: 0, child: IgnorePointer(child: Center(child: Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(14)), child: Row(mainAxisSize: MainAxisSize.min, children: [const LiveDot(size: 6), Text(v.watchers > 0 ? '${context.s.t('watching')} · ${v.watchers}' : context.s.t('watching'), style: RxTextDark.body(12, weight: FontWeight.w800))]))))),
          if (_banner != null) Positioned.fill(child: IgnorePointer(child: Center(child: _BannerBox(text: _banner!)))),
          for (final b in _bubbles)
            if (v != null)
              Positioned(
                key: ValueKey('b${b.$1}'),
                left: 0,
                right: 0,
                top: b.$2 == v.seat ? null : 120,
                bottom: b.$2 == v.seat ? 200 : null,
                child: IgnorePointer(child: Center(child: _Bubble(id: b.$3, up: b.$2 == v.seat))),
              ),
          if (v != null && (v.phase == 'round_over' || v.phase == 'game_over') && c.result == null) Positioned.fill(child: _RoundSummary(c: c, v: v)),
          if (c.result != null) Positioned.fill(
              child: MatchEnd(
                result: c.result!,
                me: v?.seat ?? 0,
                names: c.names,
                avatars: c.avatars,
                scores: v != null && v.need > 1 ? c.result!.scores : const [],
                spectator: v?.spectator ?? false,
                game: 'cards51',
                matchId: c is OnlineCards ? (c as OnlineCards).matchId : null,
                detail: v == null || c.result!.reason != 'finished'
                    ? null
                    : Column(children: [
                        _ScoreLine(name: c.names[v.seat], added: v.roundPts[0], total: v.scores[0]),
                        const SizedBox(height: 6),
                        _ScoreLine(name: c.names[v.other], added: v.roundPts[1], total: v.scores[1]),
                      ]),
                onPlayAgain: widget.onPlayAgain,
                onShown: (won) => _sfx.play(won ? 'win' : 'lose'),
              ),
            ),
          if (c.result == null) Positioned.fill(child: TableWatch(link: c.link)),
        ]),
      ),
    );
  }

  Widget _table(CardView v, {bool wide = false}) {
    final s = context.s;
    final mark = v.isKonkan ? 'KONKAN' : '51';
    final mine = v.last?.seat == v.seat;
    // the stock and the discard pile
    final piles = Row(mainAxisSize: MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.center, children: [
      _Stock(key: _stockKey, count: v.stock, width: 52, active: v.myTurn && v.phase == 'draw' && !_busy, onTap: _draw),
      SizedBox(width: wide ? 10 : 28),
      ValueListenableBuilder<int?>(
        key: _pileKey,
        valueListenable: _aim,
        builder: (context, aim, _) => _DiscardPile(
          // the card I just took is already in my hand
          cards: _coming != null && _coming == v.topDiscard ? v.discard.sublist(0, v.discard.length - 1) : v.discard,
          count: v.discardCount,
          width: 52,
          canTake: v.myTurn && v.phase == 'draw' && v.topDiscard != null && !_busy,
          hover: aim == -1,
          still: mine,
          onTap: _take,
        ),
      ),
    ]);
    final rule = Center(
      child: Text(
        v.isKonkan ? s.t('cd_konkan_rule') : s.t('cd_51_rule'),
        textAlign: TextAlign.center,
        style: RxTextDark.body(13, color: const Color(0x99FFFFFF), weight: FontWeight.w700),
      ),
    );
    // what each player laid down lies on his own side: theirs above, mine near my hand
    Widget side(bool mine) => Expanded(
          child: _MeldSide(
            key: mine ? _mineKey : null,
            title: mine && !v.spectator ? s.t('cd_mine') : '${s.t('cd_theirs')} ${c.names[mine ? v.seat : v.other]}',
            mine: mine,
            aim: _aim,
            melds: [
              for (var i = 0; i < v.melds.length; i++)
                if (v.melds[i].mine == mine) (i, v.melds[i]),
            ],
            group: (i, cw, aim) => _MeldGroup(
              key: _meldKeys.putIfAbsent(i, GlobalKey.new),
              meld: v.melds[i],
              width: cw,
              fresh: v.last != null && v.last!.meld == i && (v.last!.kind != 'discard'),
              active: v.myTurn && v.phase == 'play' && v.opened[0] && !v.isKonkan,
              hover: aim == i,
              onTap: () => _onMeld(i, _selOrdered),
            ),
          ),
        );
    final none = v.melds.isEmpty;
    return Stack(key: _feltKey, fit: StackFit.passthrough, children: [
      Positioned.fill(child: RepaintBoundary(child: BakedPaint(id: ('cards_felt', mark), painter: _FeltPainter(mark), padOf: (_) => 28, sharp: 2.5))),
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: wide
              ? Row(children: [
                  const SizedBox(width: 10),
                  piles,
                  const SizedBox(width: 8),
                  Expanded(child: none ? rule : Column(children: [side(false), const SizedBox(height: 6), side(true)])),
                ])
              : Column(children: [
                  if (none) Expanded(child: rule) else side(false),
                  const SizedBox(height: 8),
                  piles,
                  if (!none) ...[const SizedBox(height: 8), side(true)],
                ]),
        ),
      ),
    ]);
  }

  // ---------------------------------------------------------- my hand

  DateTime _lastTap = DateTime(2000);
  int _lastTapId = -1;

  void _onCardTap(CardView v, int id) {
    final now = DateTime.now();
    final dbl = _lastTapId == id && now.difference(_lastTap).inMilliseconds < 320;
    _lastTap = now;
    _lastTapId = id;
    // a quick second tap throws a card, but never while several are being picked
    if (dbl && _sel.every((x) => x == id) && !_busy && v.myTurn && v.phase == 'play' && (v.taken < 0 || v.isKonkan)) {
      _discard(id); // a double tap throws the card
      return;
    }
    _tapCard(id);
  }

  (String, Map<int, Color>) _marks = ('', const {});

  /// Cards that already form melds get a small mark of one colour, as a guide.
  Map<int, Color> _marksOf(List<int> shown) {
    final k = '$shown';
    if (_marks.$1 != k) {
      _marks = (k, {
        for (final (g, ids) in cdBestGroups([for (final id in shown) if (id >= 0) id]).indexed)
          for (final id in ids) id: _groupColors[g % _groupColors.length],
      });
    }
    return _marks.$2;
  }

  /// My cards: one row over the whole width sideways, two rows when the phone is upright.
  Widget _handArea(CardView v, {double? cardHeight}) {
    final coming = _coming;
    final shown = [
      for (final id in _order) if (!_gone.contains(id)) id,
      if (coming != null && !_order.contains(coming)) coming,
    ];
    return LayoutBuilder(builder: (context, box) {
      final two = cardHeight == null;
      final per = math.max(7, (shown.length / 2).ceil());
      return HandView(
        key: _hand,
        ids: shown,
        selected: {..._sel},
        marks: _marksOf(shown),
        glow: {
          if (_fresh >= 0) _fresh: const Color(0xFF4FC3F7),
          if (v.taken >= 0) v.taken: RxDark.flare,
          if (_declareCard >= 0) _declareCard: RxDark.win,
        },
        twoRows: two,
        cardHeight: cardHeight ?? math.min(74.0, (box.maxWidth - 16) / (1 + (per - 1) * .8)) * 1.4,
        from: (id) => _middle(c.view?.last?.kind == 'take' || id == c.view?.topDiscard ? _pileKey : _stockKey),
        onTap: (id) => _onCardTap(v, id),
        onOrder: (ids) => setState(() => _order = [...ids.where((id) => id >= 0), ..._gone]),
        onAim: (id, at) => _aim.value = at == null ? null : _under(at),
        onThrow: _onThrow,
      );
    });
  }

  static const _groupColors = [Color(0xFF4ADE80), Color(0xFF60A5FA), Color(0xFFF59E0B), Color(0xFFE879F9), Color(0xFF22D3EE)];

  /// My picture, reactions, sort, and the one big action button for the moment.
  Widget _bottomBar(CardView v, {bool compact = false}) {
    final s = context.s;
    final sel = _selOrdered;
    String label;
    VoidCallback? action;
    bool hot = false;
    final play = v.myTurn && v.phase == 'play';
    final drawing = v.myTurn && v.phase == 'draw';
    // one button that always says the next step
    if (drawing) {
      label = s.t('cd_draw_btn');
      action = _draw;
      hot = true;
    } else if (!play) {
      label = v.myTurn ? '…' : s.t('cd_wait_turn');
    } else if (v.isKonkan) {
      if (_declareCard >= 0) {
        label = s.t('cd_konkan');
        action = _declare;
        hot = true;
      } else if (sel.length == 1) {
        label = s.t('cd_discard');
        action = () => _discard(sel.first);
        hot = true;
      } else {
        label = s.t('cd_pick_discard');
      }
    } else {
      final best = _bestPts(v);
      final split = _split(sel);
      if (split != null) {
        final enough = v.opened[0] || split.$2 >= cdOpenMin;
        label = enough ? '${s.t(v.opened[0] ? 'cd_lay' : 'cd_open')} · ${split.$2}' : '${s.t('cd_picked')} ${split.$2} / $cdOpenMin';
        action = enough ? _layDown : null;
        hot = enough;
      } else if (sel.length == 1 && v.taken < 0) {
        label = s.t('cd_discard');
        action = () => _discard(sel.first);
        hot = true;
      } else if (sel.isNotEmpty) {
        label = s.t('cd_pick_whole');
      } else if (v.opened[0] ? best > 0 : best >= cdOpenMin) {
        label = '${s.t('cd_choose')} · $best';
        action = _suggest;
        hot = true;
      } else if (v.taken >= 0) {
        label = s.t('cd_hint_use_taken');
      } else {
        label = s.t('cd_pick_discard');
      }
    }
    final me = v.seat;
    final d = c.deadline;
    final avatar = SizedBox(
      width: 54,
      height: 54,
      child: Stack(alignment: Alignment.center, children: [
        if (v.myTurn)
          TurnRing(deadline: d, total: c.turnTotal, size: 54, frozen: c.link?.rivalAway ?? false),
        Avatar(name: c.names[me], avatar: c.avatars[me], size: 44, ring: Colors.transparent),
      ]),
    );
    if (v.spectator) {
      // looking on: this seat is a player like the other one, with nothing to press
      final turn = v.turn == me && (v.phase == 'draw' || v.phase == 'play');
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: Row(children: [
          SizedBox(
            width: 54,
            height: 54,
            child: Stack(alignment: Alignment.center, children: [
              if (turn) TurnRing(deadline: d, total: c.turnTotal, size: 54, frozen: false),
              Avatar(name: c.names[me], avatar: c.avatars[me], size: 44, ring: Colors.transparent),
            ]),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Directionality(textDirection: TextDirection.ltr, child: Text(c.names[me], maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(15, weight: FontWeight.w700))),
              if (turn) Text(s.t('dom_thinking'), style: RxTextDark.body(12, color: RxDark.gold, weight: FontWeight.w700)),
            ]),
          ),
          _ScoreBox(score: v.scores[0]),
        ]),
      );
    }
    if (compact) {
      // sideways side panel: me and my buttons, then the big action button under them
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            avatar,
            const SizedBox(width: 6),
            if (c.link != null) ...[MicButton(link: c.link, size: 40), const SizedBox(width: 6)],
            _RoundBtn(child: const Icon(Icons.add_reaction_outlined, size: 20, color: RxDark.bone), onTap: _pickEmote),
            const SizedBox(width: 6),
            _RoundBtn(child: const Icon(Icons.auto_awesome_motion_rounded, size: 20, color: RxDark.bone), onTap: _arrange),
            const Spacer(),
            _ScoreBox(score: v.scores[0]),
          ]),
          const SizedBox(height: 8),
          _GoldButton(label: label, onTap: action, hot: hot),
        ]),
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
      child: Row(children: [
        SizedBox(
          width: 54,
          height: 54,
          child: Stack(alignment: Alignment.center, children: [
            if (v.myTurn)
              TurnRing(deadline: d, total: c.turnTotal, size: 54, frozen: c.link?.rivalAway ?? false),
            Avatar(name: c.names[me], avatar: c.avatars[me], size: 44, ring: Colors.transparent),
          ]),
        ),
        const SizedBox(width: 6),
        if (c.link != null) ...[MicButton(link: c.link, size: 40), const SizedBox(width: 6)],
        _RoundBtn(child: const Icon(Icons.add_reaction_outlined, size: 20, color: RxDark.bone), onTap: _pickEmote),
        const SizedBox(width: 6),
        _RoundBtn(child: const Icon(Icons.auto_awesome_motion_rounded, size: 20, color: RxDark.bone), onTap: _arrange),
        const SizedBox(width: 10),
        Expanded(child: _GoldButton(label: label, onTap: action, hot: hot)),
        const SizedBox(width: 8),
        _ScoreBox(score: v.scores[0]),
      ]),
    );
  }
}

class _RoundBtn extends StatelessWidget {
  const _RoundBtn({required this.child, required this.onTap});
  final Widget child;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(color: const Color(0x44000000), shape: BoxShape.circle, border: Border.all(color: const Color(0x33FFFFFF))),
          alignment: Alignment.center,
          child: child,
        ),
      );
}

class _GoldButton extends StatelessWidget {
  const _GoldButton({required this.label, required this.onTap, this.hot = false});
  final String label;
  final VoidCallback? onTap;
  final bool hot;
  @override
  Widget build(BuildContext context) {
    final on = onTap != null;
    return GestureDetector(
      onTap: onTap,
      child: _Pulse(
        enabled: hot,
        child: Container(
          height: 48,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: on ? const [Color(0xFFE3B451), Color(0xFFA8781E), Color(0xFF7E5712)] : const [Color(0xFF6E5A2E), Color(0xFF4A3B1C)],
            ),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: on ? const Color(0xFFFFE6A3) : const Color(0x33FFE6A3), width: 1.2),
            boxShadow: hot ? [BoxShadow(color: RxDark.gold.withAlpha(140), blurRadius: 18)] : const [BoxShadow(color: Color(0x66000000), blurRadius: 6, offset: Offset(0, 3))],
          ),
          child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.display(18, color: on ? Colors.white : const Color(0x88FFFFFF))),
        ),
      ),
    );
  }
}

class _Fan extends StatelessWidget {
  const _Fan({required this.ids, required this.width, required this.step, this.faceDown = false});
  final List<int> ids;
  final double width, step;
  final bool faceDown;
  @override
  Widget build(BuildContext context) {
    if (ids.isEmpty) return const SizedBox.shrink();
    return SizedBox(
      width: width + step * (ids.length - 1),
      height: width * 1.4,
      child: Stack(children: [
        for (var i = 0; i < ids.length; i++) Positioned(left: i * step, child: PlayingCard(id: ids[i], width: width, faceDown: faceDown)),
      ]),
    );
  }
}

/// One player's part of the felt, with his name. The cards shrink a little when he has laid
/// down many, so everything stays in view.
class _MeldSide extends StatelessWidget {
  const _MeldSide({super.key, required this.title, required this.mine, required this.melds, required this.aim, required this.group});
  final String title;
  final bool mine;
  final List<(int, CdTableMeld)> melds;
  final ValueNotifier<int?> aim;
  final Widget Function(int index, double cardWidth, int? aim) group;

  double _fit(double w, double h) {
    for (var cw = 40.0; cw > 22; cw -= 2) {
      var x = 0.0;
      var rows = 1;
      for (final (_, m) in melds) {
        final mw = cw * (1 + .42 * (m.cards.length - 1)) + 11;
        if (x > 0 && x + mw > w) {
          rows++;
          x = 0;
        }
        x += mw + 6;
      }
      if (rows * (cw * 1.4 + 10) + (rows - 1) * 5 <= h) return cw;
    }
    return 22;
  }

  @override
  Widget build(BuildContext context) {
    final color = mine ? RxDark.gold : const Color(0xFF9CC3FF);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(8, 3, 8, 4),
      decoration: BoxDecoration(color: color.withAlpha(20), borderRadius: BorderRadius.circular(12), border: Border.all(color: color.withAlpha(70))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, textDirection: TextDirection.rtl, style: RxTextDark.body(11.5, color: color, weight: FontWeight.w800).copyWith(height: 1.3)),
        Expanded(
          child: LayoutBuilder(builder: (context, box) {
            final cw = _fit(box.maxWidth, box.maxHeight);
            return Center(
              child: SingleChildScrollView(
                child: ValueListenableBuilder<int?>(
                  valueListenable: aim,
                  builder: (context, at, _) => Wrap(spacing: 6, runSpacing: 5, alignment: WrapAlignment.center, children: [for (final (i, _) in melds) group(i, cw, at)]),
                ),
              ),
            );
          }),
        ),
      ]),
    );
  }
}

class _MeldGroup extends StatelessWidget {
  const _MeldGroup({super.key, required this.meld, required this.width, required this.fresh, required this.active, required this.hover, required this.onTap});
  final CdTableMeld meld;
  final double width;
  final bool fresh, active, hover;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: active ? onTap : null,
        child: TweenAnimationBuilder<double>(
          key: ValueKey('${meld.cards.length}-${meld.cards.first}'),
          tween: Tween(begin: fresh ? 0.6 : 1, end: 1),
          duration: const Duration(milliseconds: 380),
          curve: Curves.easeOutBack,
          builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
          child: Container(
            padding: const EdgeInsets.fromLTRB(4, 4, 4, 3),
            decoration: BoxDecoration(
              color: hover ? const Color(0x40F5C451) : const Color(0x1A000000),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: hover ? RxDark.gold : (meld.mine ? const Color(0x66F5C451) : const Color(0x33FFFFFF)), width: hover ? 1.6 : 1),
            ),
            child: _Fan(ids: meld.cards, width: width, step: width * 0.42),
          ),
        ),
      );
}

class _Stock extends StatelessWidget {
  const _Stock({super.key, required this.count, required this.width, required this.active, required this.onTap});
  final int count;
  final double width;
  final bool active;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final layers = math.min(5, (count / 12).ceil());
    return GestureDetector(
      onTap: onTap,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          width: width + 8,
          height: width * 1.4 + 8,
          child: Stack(children: [
            for (var i = 0; i < layers; i++) Positioned(left: i * 1.5, top: (layers - i) * 1.5, child: PlayingCard(id: 0, width: width, faceDown: true)),
            if (active)
              Positioned.fill(
                child: _Pulse(child: Container(decoration: BoxDecoration(borderRadius: BorderRadius.circular(width * .1), border: Border.all(color: RxDark.gold, width: 2)))),
              ),
          ]),
        ),
        const SizedBox(height: 3),
        Text('$count', style: RxTextDark.score(12, color: const Color(0xCCFFFFFF))),
      ]),
    );
  }
}

class _DiscardPile extends StatelessWidget {
  const _DiscardPile({required this.cards, required this.count, required this.width, required this.canTake, required this.hover, required this.still, required this.onTap});
  final List<int> cards;
  final int count;
  final double width;
  final bool canTake, hover;
  final bool still; // my own card glided here already
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final under = cards.length >= 2 ? cards.sublist(math.max(0, cards.length - 3), cards.length - 1) : const <int>[];
    return GestureDetector(
      onTap: onTap,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          width: width + 16,
          height: width * 1.4 + 8,
          child: Stack(alignment: Alignment.center, children: [
            Container(
              width: width,
              height: width * 1.4,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(width * .1),
                border: Border.all(color: hover ? RxDark.gold : const Color(0x55FFFFFF), width: hover ? 2 : 1),
                color: hover ? const Color(0x33F5C451) : const Color(0x14000000),
              ),
            ),
            for (var i = 0; i < under.length; i++)
              Transform.rotate(angle: (i.isEven ? -1 : 1) * 0.12, child: PlayingCard(id: under[i], width: width, dim: true)),
            if (cards.isNotEmpty)
              TweenAnimationBuilder<double>(
                key: ValueKey('d${cards.last}-$count'),
                tween: Tween(begin: still ? 1 : 0, end: 1),
                duration: const Duration(milliseconds: 260),
                curve: Curves.easeOutCubic,
                builder: (_, t, ch) => Transform.translate(offset: Offset(0, (1 - t) * -26), child: Opacity(opacity: t, child: ch)),
                child: PlayingCard(id: cards.last, width: width, glow: canTake ? RxDark.gold.withAlpha(150) : null),
              ),
          ]),
        ),
        const SizedBox(height: 3),
        Text('$count', style: RxTextDark.score(12, color: const Color(0xCCFFFFFF))),
      ]),
    );
  }
}

class _Pulse extends StatefulWidget {
  const _Pulse({required this.child, this.enabled = true});
  final Widget child;
  final bool enabled;
  @override
  State<_Pulse> createState() => _PulseState();
}

class _PulseState extends State<_Pulse> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 900));

  void _sync() {
    if (widget.enabled == _a.isAnimating) return;
    widget.enabled ? _a.repeat(reverse: true) : _a.value = 1;
  }

  @override
  void initState() {
    super.initState();
    _sync();
  }

  @override
  void didUpdateWidget(_Pulse old) {
    super.didUpdateWidget(old);
    _sync();
  }

  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.enabled ? RepaintBoundary(child: FadeTransition(opacity: Tween(begin: 0.55, end: 1.0).animate(_a), child: widget.child)) : widget.child;
}

class _FeltPainter extends CustomPainter {
  _FeltPainter(this.mark);
  final String mark;
  @override
  void paint(Canvas canvas, Size size) {
    final outer = RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(26));
    canvas.drawRRect(outer.shift(const Offset(0, 6)), Paint()
      ..color = const Color(0x99000000)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 10));
    canvas.drawRRect(
      outer,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xFF8A5530), Color(0xFF5B3219), Color(0xFF3B1F0E)],
        ).createShader(Offset.zero & size),
    );
    // wood grain
    final grain = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = .7
      ..color = const Color(0x1FFFE1B0);
    final rnd = math.Random(7);
    for (var i = 0; i < 18; i++) {
      final inset = 1.5 + rnd.nextDouble() * 7;
      canvas.drawRRect(outer.deflate(inset), grain..color = Color.fromARGB(14 + rnd.nextInt(20), 255, 225, 176));
    }
    final felt = outer.deflate(10);
    canvas.drawRRect(
      felt,
      Paint()
        ..shader = const RadialGradient(center: Alignment(0, -0.1), radius: 0.95, colors: [_feltHi, Color(0xFF16488F), _feltLo]).createShader(felt.outerRect),
    );
    // inner shadow of the rail on the felt
    canvas.save();
    canvas.clipRRect(felt);
    canvas.drawRRect(felt.inflate(6), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 14
      ..color = const Color(0x88000000)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 8));
    // a fine weave
    final weave = Paint()..color = const Color(0x08FFFFFF);
    for (double y = felt.top; y < felt.bottom; y += 3) {
      canvas.drawRect(Rect.fromLTWH(felt.left, y, felt.width, 1), weave);
    }
    canvas.restore();
    canvas.drawRRect(felt.deflate(1), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4
      ..color = _goldLine.withAlpha(200));
    canvas.drawRRect(felt.deflate(12), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = _goldLine.withAlpha(70));
    // the table's mark, printed faintly in the middle
    final tp = TextPainter(
      text: TextSpan(text: mark, style: TextStyle(fontFamily: 'Anton', fontSize: mark.length > 2 ? size.width * .14 : size.width * .32, color: const Color(0x12F5C451), letterSpacing: 4)),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, Offset((size.width - tp.width) / 2, (size.height - tp.height) / 2 - size.height * .08));
    // brass corner studs
    for (final p in [const Offset(13, 13), Offset(size.width - 13, 13), Offset(13, size.height - 13), Offset(size.width - 13, size.height - 13)]) {
      canvas.drawCircle(p, 3.2, Paint()
        ..shader = const RadialGradient(center: Alignment(-0.3, -0.3), colors: [Color(0xFFFFE4A0), Color(0xFF9A6E1E)]).createShader(Rect.fromCircle(center: p, radius: 3.2)));
    }
  }

  @override
  bool shouldRepaint(_FeltPainter old) => old.mark != mark;
}

class _Strip extends StatelessWidget {
  const _Strip({required this.c, required this.seat, required this.view, this.compact = false});
  final CardsController c;
  final int seat;
  final CardView view;
  final bool compact; // side panel: no face-down fan
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = view;
    final me = seat == v.seat;
    final idx = me ? 0 : 1;
    final active = v.turn == seat && (v.phase == 'draw' || v.phase == 'play');
    final d = c.deadline;
    final name = seat < c.names.length ? c.names[seat] : '';
    final avatar = seat < c.avatars.length ? c.avatars[seat] : '';
    final status = active
        ? (me ? (v.phase == 'draw' ? s.t('cd_your_draw') : s.t('cd_your_play')) : s.t('dom_thinking'))
        : (v.isKonkan ? '${s.t('cd_cards')} ${me ? v.hand.length : v.oppCount}' : (v.opened[idx] ? s.t('cd_opened') : s.t('cd_not_opened')));
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      child: Row(children: [
        SizedBox(
          width: 48,
          height: 48,
          child: Stack(alignment: Alignment.center, children: [
            if (active)
              TurnRing(deadline: d, total: c.turnTotal, size: 48, frozen: c.link?.rivalAway ?? false),
            Avatar(name: name, avatar: avatar, size: 38, ring: Colors.transparent),
          ]),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(17, weight: FontWeight.w800))),
            Text(status, style: RxTextDark.body(12, color: active ? RxDark.gold : const Color(0xB3F4F1EA), weight: FontWeight.w700)),
          ]),
        ),
        if (!me && !compact)
          Directionality(
            textDirection: TextDirection.ltr,
            child: _Fan(ids: List.filled(math.min(v.oppCount, 8), 0), width: 20, step: 6, faceDown: true),
          ),
        if (!me) Padding(padding: const EdgeInsets.symmetric(horizontal: 6), child: Text('${v.oppCount}', style: RxTextDark.score(14))),
        const SizedBox(width: 8),
        _ScoreBox(score: v.scores[idx]),
      ]),
    );
  }
}

/// Points so far, with a bar towards 101 (reaching it loses).
class _ScoreBox extends StatelessWidget {
  const _ScoreBox({required this.score});
  final int score;
  @override
  Widget build(BuildContext context) {
    final f = (score / cdLimit).clamp(0.0, 1.0);
    final color = f > .75 ? const Color(0xFFFF3B30) : (f > .45 ? RxDark.gold : RxDark.win);
    return Container(
      width: 64,
      padding: const EdgeInsets.fromLTRB(8, 4, 8, 6),
      decoration: BoxDecoration(color: const Color(0x44000000), borderRadius: BorderRadius.circular(10)),
      child: Column(children: [
        Directionality(
          textDirection: TextDirection.ltr,
          child: Row(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
            Text('$score', style: RxTextDark.score(18)),
            Text('/$cdLimit', style: RxTextDark.body(10, color: const Color(0x99F4F1EA))),
          ]),
        ),
        const SizedBox(height: 3),
        ClipRRect(
          borderRadius: BorderRadius.circular(2),
          child: LinearProgressIndicator(value: f, minHeight: 3, backgroundColor: const Color(0x22FFFFFF), color: color),
        ),
      ]),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.text, required this.color});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(color: const Color(0x66000000), borderRadius: BorderRadius.circular(20), border: Border.all(color: color.withAlpha(110))),
        child: Text(text, style: RxTextDark.body(12, color: color, weight: FontWeight.w700)),
      );
}

class _BannerBox extends StatelessWidget {
  const _BannerBox({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0.6, end: 1),
        duration: const Duration(milliseconds: 260),
        curve: Curves.easeOutBack,
        builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
        child: Container(
          margin: const EdgeInsets.symmetric(horizontal: 30),
          padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 12),
          decoration: BoxDecoration(
            color: const Color(0xE60A1430),
            borderRadius: BorderRadius.circular(30),
            border: Border.all(color: RxDark.gold.withAlpha(160)),
          ),
          child: Text(text, textAlign: TextAlign.center, style: RxTextDark.display(18)),
        ),
      );
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.id, required this.up});
  final String id;
  final bool up;
  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 2500),
      builder: (_, t, __) {
        final pop = t < 0.15 ? Curves.easeOutBack.transform(t / 0.15) : 1.0;
        final fade = t > 0.75 ? 1 - (t - 0.75) / 0.25 : 1.0;
        return Opacity(
          opacity: fade.clamp(0.0, 1.0),
          child: Transform.translate(
            offset: Offset(0, (up ? -1 : 1) * 60 * Curves.easeOut.transform(t)),
            child: Transform.rotate(
              angle: math.sin(t * math.pi * 6) * 0.12 * (1 - t),
              child: Transform.scale(
                scale: 0.3 + 0.9 * pop,
                child: Container(
                  padding: const EdgeInsets.all(14),
                  decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xCC0A1430)),
                  child: Text(emoteGlyph[id] ?? '🙂', style: const TextStyle(fontSize: 46)),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _RoundSummary extends StatelessWidget {
  const _RoundSummary({required this.c, required this.v});
  final CardsController c;
  final CardView v;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final iWon = v.roundWinner == v.seat;
    final draw = v.roundWinner < 0;
    final gameEnd = v.phase == 'game_over';
    final title = gameEnd
        ? (v.scores[0] < v.scores[1] ? s.t('cd_game_won') : s.t('cd_game_lost'))
        : (draw ? s.t('cd_round_draw') : (iWon ? s.t('cd_round_won') : s.t('cd_round_lost')));
    final good = gameEnd ? v.scores[0] < v.scores[1] : iWon;
    return Container(
      color: const Color(0x99000000),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(20),
      child: Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: const Color(0xF20A1430),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: (good ? RxDark.win : RxDark.flare).withAlpha(130)),
        ),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(title, style: RxTextDark.display(24, color: good ? RxDark.win : RxDark.bone)),
          if (v.roundDouble) ...[
            const SizedBox(height: 6),
            Text(s.t('cd_double'), style: RxTextDark.body(14, color: RxDark.gold, weight: FontWeight.w900)),
          ],
          const SizedBox(height: 14),
          _ScoreLine(name: c.names[v.seat], added: v.roundPts[0], total: v.scores[0]),
          const SizedBox(height: 8),
          _ScoreLine(name: c.names[v.other], added: v.roundPts[1], total: v.scores[1]),
          if (v.oppHand.isNotEmpty) ...[
            const SizedBox(height: 14),
            Text(s.t('cd_their_hand'), style: RxTextDark.body(12, color: RxDark.muted, weight: FontWeight.w700)),
            const SizedBox(height: 6),
            Directionality(textDirection: TextDirection.ltr, child: _Fan(ids: v.oppHand, width: 30, step: 16)),
          ],
          const SizedBox(height: 18),
          if (!c.online)
            RxButton(label: gameEnd ? s.t('tw_next_game') : s.t('cd_next_round'), onPressed: c.nextRound)
          else
            NextRoundIn(c.deadline),
        ]),
      ),
    );
  }
}

class _ScoreLine extends StatelessWidget {
  const _ScoreLine({required this.name, required this.added, required this.total});
  final String name;
  final int added, total;
  @override
  Widget build(BuildContext context) {
    final f = (total / cdLimit).clamp(0.0, 1.0);
    return SizedBox(
      width: 260,
      child: Column(children: [
        Row(children: [
          Expanded(child: Align(alignment: AlignmentDirectional.centerStart, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, textDirection: TextDirection.ltr, style: RxTextDark.body(14, weight: FontWeight.w800)))),
          const SizedBox(width: 8),
          if (added > 0) Text('+$added  ', style: RxTextDark.score(16, color: RxDark.flare)),
          Directionality(textDirection: TextDirection.ltr, child: Text('$total/$cdLimit', style: RxTextDark.score(16))),
        ]),
        const SizedBox(height: 4),
        ClipRRect(
          borderRadius: BorderRadius.circular(3),
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: ((total - added) / cdLimit).clamp(0.0, 1.0), end: f),
            duration: const Duration(milliseconds: 900),
            curve: Curves.easeOutCubic,
            builder: (_, t, __) => LinearProgressIndicator(value: t, minHeight: 6, backgroundColor: const Color(0x22FFFFFF), color: t > .75 ? const Color(0xFFFF3B30) : RxDark.gold),
          ),
        ),
      ]),
    );
  }
}
