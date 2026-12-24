import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';

import 'card_face.dart';

/// A card that is on its way from the stock: its face is not known yet.
const cardOnItsWay = -1;

/// My hand. The cards are drawn as kept pictures and moved by one clock, without rebuilding any
/// widget: a card sticks to the finger, the others make room for it at once, and letting go
/// drops it in the gap. Dealt and drawn cards glide in from the pile, thrown ones glide out.
class HandView extends StatefulWidget {
  const HandView({
    super.key,
    required this.ids,
    required this.selected,
    required this.marks,
    required this.glow,
    required this.cardHeight,
    required this.twoRows,
    required this.from,
    required this.onTap,
    required this.onOrder,
    required this.onAim,
    required this.onThrow,
  });

  final List<int> ids;
  final Set<int> selected;

  /// The colour of the meld a card already belongs to, and the light around special cards.
  final Map<int, Color> marks, glow;
  final double cardHeight;
  final bool twoRows;

  /// Where a new card comes from (on the screen).
  final Offset? Function(int id) from;
  final ValueChanged<int> onTap;
  final ValueChanged<List<int>> onOrder;

  /// The card is held over the table at this point (null: back over the hand).
  final void Function(int id, Offset? at) onAim;

  /// Let go over the table. True when the card was played, false sends it back to the hand.
  final bool Function(int id, Offset at) onThrow;

  static double heightFor(double cardHeight, bool twoRows) => twoRows ? 14 + cardHeight * 1.62 + 6 : 14 + cardHeight + 3;

  @override
  State<HandView> createState() => HandViewState();
}

class _Card {
  _Card(this.at, {this.angle = 0, this.scale = 1, this.wait = 0});
  Offset at;
  double angle, scale;
  double wait; // seconds before it starts to move (dealing one by one)
}

class _Exit {
  _Exit(this.to, this.scale);
  final Offset to;
  final double scale;
  bool sure = false; // the move was accepted
}

class HandViewState extends State<HandView> with SingleTickerProviderStateMixin {
  late final Ticker _clock = createTicker(_tick);
  final _paint = ValueNotifier<int>(0);
  final Map<int, _Card> _cards = {};
  final Map<int, _Exit> _exits = {};
  final Map<int, (_Card, _Exit)> _out = {};
  Duration _last = Duration.zero;

  Size _size = Size.zero;
  double _w = 0, _h = 0;
  List<Offset> _slots = const [];

  // the finger
  int? _pointer;
  int _held = cardOnItsWay - 1;
  bool _dragging = false, _over = false;
  Offset _down = Offset.zero, _finger = Offset.zero, _hold = Offset.zero, _holdTo = Offset.zero;
  int _gap = 0;

  bool get dragging => _dragging;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _sync();
    });
  }

  @override
  void didUpdateWidget(HandView old) {
    super.didUpdateWidget(old);
    _measure();
    _sync();
  }

  @override
  void dispose() {
    _clock.dispose();
    _paint.dispose();
    super.dispose();
  }

  // ------------------------------------------------------------ moves asked for by the table

  /// The next time this card leaves the hand it glides to [to] (on the screen).
  void leaveTo(int id, Offset to, double width) {
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.hasSize || _w == 0) return;
    _exits[id] = _Exit(box.globalToLocal(to), width / _w);
  }

  /// The table shows the played cards now: the ones that left can go.
  void landed() {
    for (final e in _exits.values) {
      e.sure = true;
    }
    for (final e in _out.values) {
      e.$2.sure = true;
    }
    _run();
  }

  void refused() => _exits.clear();

  // ------------------------------------------------------------ where the cards belong

  void _measure() {
    final n = widget.ids.length;
    if (_size.width <= 0) return;
    if (!widget.twoRows) {
      _h = widget.cardHeight;
      _w = _h / 1.4;
      final step = n < 2 ? 0.0 : math.min(_w * .86, (_size.width - 12 - _w) / (n - 1));
      final x = (_size.width - _w - step * (n - 1)) / 2 + _w / 2;
      _slots = [for (var i = 0; i < n; i++) Offset(x + i * step, 14 + _h / 2)];
      return;
    }
    final per = math.max(1, (n / 2).ceil());
    _h = widget.cardHeight;
    _w = _h / 1.4;
    final step = per < 2 ? 0.0 : math.min(_w * .8, (_size.width - 12 - _w) / (per - 1));
    _slots = [
      for (var i = 0; i < n; i++)
        () {
          final row = i ~/ per, inRow = row == 0 ? per : n - per;
          final x = (_size.width - _w - step * (inRow - 1)) / 2 + _w / 2;
          return Offset(x + (i % per) * step, 14 + _h / 2 + row * _h * .62);
        }(),
    ];
  }

  Offset? _local(Offset? g) {
    final box = context.findRenderObject();
    return g == null || box is! RenderBox || !box.hasSize ? null : box.globalToLocal(g);
  }

  void _sync() {
    if (_slots.length != widget.ids.length) _measure();
    if (_slots.length != widget.ids.length) return;
    final ids = widget.ids.toSet();
    final fresh = [for (final id in widget.ids) if (!_cards.containsKey(id)) id];
    final waiting = ids.contains(cardOnItsWay) ? null : _cards[cardOnItsWay];
    final deal = fresh.length > 5;
    for (final (i, id) in fresh.indexed) {
      final back = _out.remove(id);
      if (back != null) {
        _cards[id] = back.$1; // refused: it comes back from where it is
      } else if (waiting != null && fresh.length == 1) {
        _cards[id] = waiting; // the card on its way turned out to be this one
      } else {
        final at = _local(widget.from(id));
        _cards[id] = _Card(at ?? _slots[widget.ids.indexOf(id)], scale: at == null ? 1 : .7, angle: at == null ? 0 : -.25, wait: deal ? i * .05 : 0);
      }
    }
    for (final id in _cards.keys.toList()) {
      if (ids.contains(id)) continue;
      final c = _cards.remove(id)!;
      final e = _exits.remove(id);
      if (e != null) _out[id] = (c, e);
      if (id == _held) _letGo();
    }
    _run();
  }

  /// Where every card should be this moment.
  Offset _home(int i) {
    final id = widget.ids[i];
    var s = i;
    if (_dragging) {
      final h = widget.ids.indexOf(_held);
      if (h >= 0) {
        s = i > h ? i - 1 : i;
        if (s >= _gap) s++;
      }
    }
    return _slots[s] - Offset(0, widget.selected.contains(id) ? 13 : 0);
  }

  void _run() {
    if (!mounted) return;
    if (!_clock.isActive) {
      _last = Duration.zero;
      _clock.start();
    }
    _paint.value++;
  }

  void _tick(Duration now) {
    // a late picture must not make the cards jump too far
    final dt = ((now - _last).inMicroseconds / 1e6).clamp(0.0, .05);
    _last = now;
    final k = 1 - math.exp(-dt * 17), fast = 1 - math.exp(-dt * 26);
    var busy = _dragging;
    bool go(_Card c, Offset to, double angle, double scale, double k) {
      if (c.wait > 0) {
        c.wait -= dt;
        return true;
      }
      c
        ..at = Offset.lerp(c.at, to, k)!
        ..angle += (angle - c.angle) * k
        ..scale += (scale - c.scale) * k;
      if ((c.at - to).distanceSquared < .06 && (c.angle - angle).abs() < .003 && (c.scale - scale).abs() < .003) {
        c
          ..at = to
          ..angle = angle
          ..scale = scale;
        return false;
      }
      return true;
    }

    for (var i = 0; i < widget.ids.length && i < _slots.length; i++) {
      final c = _cards[widget.ids[i]];
      if (c == null) continue;
      if (_dragging && widget.ids[i] == _held) {
        _hold = Offset.lerp(_hold, _holdTo, fast)!;
        c
          ..at = _finger + _hold
          ..angle += (.1 - c.angle) * fast
          ..scale += (1.06 - c.scale) * fast;
      } else if (go(c, _home(i), 0, 1, k)) {
        busy = true;
      }
    }
    for (final id in _out.keys.toList()) {
      final (c, e) = _out[id]!;
      if (go(c, e.to, 0, e.scale, k)) {
        busy = true;
      } else if (e.sure) {
        _out.remove(id);
      }
    }
    _paint.value++;
    if (!busy) _clock.stop();
  }

  // ------------------------------------------------------------ the finger

  int? _hit(Offset p) {
    for (var i = widget.ids.length - 1; i >= 0; i--) {
      final id = widget.ids[i], c = _cards[id];
      if (c == null || id < 0) continue;
      // the edge below the hand still belongs to the card above it
      if ((p.dx - c.at.dx).abs() <= _w / 2 && p.dy >= c.at.dy - _h / 2 - 4 && p.dy <= c.at.dy + _h / 2 + 14) return id;
    }
    return null;
  }

  int _nearest(Offset p) {
    var best = 0;
    var d = double.infinity;
    for (var i = 0; i < _slots.length; i++) {
      // of the back row only the upper part shows
      final y = widget.twoRows && i < (_slots.length / 2).ceil() ? _slots[i].dy - _h * .19 : _slots[i].dy;
      final v = (p.dx - _slots[i].dx).abs() + (widget.twoRows ? 1.6 * (p.dy - y).abs() : 0);
      if (v < d) {
        d = v;
        best = i;
      }
    }
    return best;
  }

  void _onDown(PointerDownEvent e) {
    if (_pointer != null) return;
    final id = _hit(e.localPosition);
    if (id == null) return;
    _pointer = e.pointer;
    _held = id;
    _down = _finger = e.localPosition;
    _dragging = _over = false;
  }

  void _onMove(PointerMoveEvent e) {
    if (e.pointer != _pointer) return;
    _finger = e.localPosition;
    final c = _cards[_held];
    if (c == null) return;
    if (!_dragging) {
      if ((_finger - _down).distance < 7) return;
      _dragging = true;
      _gap = widget.ids.indexOf(_held);
      _hold = c.at - _finger;
      // held a little above the finger, so it can be read
      _holdTo = Offset((c.at.dx - _down.dx) * .5, -_h * .34);
      HapticFeedback.selectionClick();
    }
    c.at = _finger + _hold;
    final over = _finger.dy < -26;
    if (over || _over) widget.onAim(_held, over ? e.position : null);
    _over = over;
    if (!over) {
      final g = _nearest(Offset(_finger.dx + _holdTo.dx, _finger.dy));
      if (g != _gap) {
        _gap = g;
        HapticFeedback.selectionClick();
      }
    }
    _run();
  }

  void _onUp(PointerUpEvent e) {
    if (e.pointer != _pointer) return;
    final id = _held, was = _dragging, over = _over, gap = _gap;
    _letGo();
    if (!was) {
      widget.onTap(id);
      return;
    }
    if (over) {
      widget.onAim(id, null);
      if (widget.onThrow(id, e.position)) return;
    }
    if (widget.ids.indexOf(id) != gap && gap < widget.ids.length) {
      widget.onOrder([...widget.ids]
        ..remove(id)
        ..insert(gap, id));
    }
    _run();
  }

  void _onCancel(PointerCancelEvent e) {
    if (e.pointer != _pointer) return;
    if (_over) widget.onAim(_held, null);
    _letGo();
    _run();
  }

  void _letGo() {
    _pointer = null;
    _held = cardOnItsWay - 1;
    _dragging = _over = false;
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, box) {
        final size = Size(box.maxWidth, HandView.heightFor(widget.cardHeight, widget.twoRows));
        if (size != _size) {
          _size = size;
          _measure();
          WidgetsBinding.instance.addPostFrameCallback((_) => _run());
        }
        return RepaintBoundary(
          child: Listener(
            behavior: HitTestBehavior.opaque,
            onPointerDown: _onDown,
            onPointerMove: _onMove,
            onPointerUp: _onUp,
            onPointerCancel: _onCancel,
            child: CustomPaint(size: size, painter: _HandPainter(this, math.min(MediaQuery.devicePixelRatioOf(context), 3))),
          ),
        );
      });
}

class _HandPainter extends CustomPainter {
  _HandPainter(this.s, this.dpr) : super(repaint: s._paint);
  final HandViewState s;
  final double dpr;

  @override
  void paint(Canvas canvas, Size size) {
    final hand = s.widget;
    void one(int id, _Card c, {bool held = false}) {
      if (c.wait > 0) return;
      canvas.save();
      canvas.translate(c.at.dx, c.at.dy);
      if (c.angle != 0) canvas.rotate(c.angle);
      if (c.scale != 1) canvas.scale(c.scale);
      final r = Rect.fromCenter(center: Offset.zero, width: s._w, height: s._h);
      paintCard(canvas, id, r, dpr, alpha: held ? .9 : 1);
      final glow = hand.glow[id], sel = hand.selected.contains(id);
      if (glow != null || sel) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(r.inflate(.5), Radius.circular(s._w * .09)),
          Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 2.4
            ..color = sel ? const Color(0xFFF5C451) : glow!,
        );
      }
      final mark = hand.marks[id];
      if (mark != null && !held) {
        canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(r.left + s._w * .06, r.top - 5, s._w * .3, 4), const Radius.circular(2)), Paint()..color = mark);
      }
      canvas.restore();
    }

    for (final id in hand.ids) {
      final c = s._cards[id];
      if (c != null && !(s._dragging && id == s._held)) one(id, c);
    }
    s._out.forEach((id, o) => one(id, o.$1));
    final h = s._cards[s._held];
    if (s._dragging && h != null) one(s._held, h, held: true);
  }

  @override
  bool shouldRepaint(_HandPainter o) => true;
}
