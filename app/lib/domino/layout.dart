import 'dart:ui';

import 'engine.dart';

/// A tile laid out on the table, in tile units (short side = 1, long side = 2).
/// [v1] is the left (or top) half, [v2] the right (or bottom) half.
class LaidTile {
  const LaidTile(this.key, this.v1, this.v2, this.rect, this.vertical);
  final String key;
  final int v1;
  final int v2;
  final Rect rect;
  final bool vertical;
}

/// Where the next tile on each side would go (to show the drop targets).
class ChainLayout {
  const ChainLayout(this.tiles, this.leftTarget, this.rightTarget);
  final List<LaidTile> tiles;
  final Rect? leftTarget;
  final Rect? rightTarget;

  Rect get bounds {
    if (tiles.isEmpty) return const Rect.fromLTWH(-1, -1, 2, 2);
    var r = tiles.first.rect;
    for (final t in tiles) {
      r = r.expandToInclude(t.rect);
    }
    if (leftTarget != null) r = r.expandToInclude(leftTarget!);
    if (rightTarget != null) r = r.expandToInclude(rightTarget!);
    return r;
  }
}

/// Lays the line out like a real table: from the first tile it runs left and right,
/// doubles sit crosswise, and at the edge [halfWidth] it turns a corner and comes back
/// one row further out (down on the right, up on the left).
ChainLayout layoutChain(Tile? first, List<Placed> armL, List<Placed> armR, {double halfWidth = 5.5}) {
  final out = <LaidTile>[];
  if (first == null) return const ChainLayout([], null, null);
  double leftX;
  double rightX;
  if (first.isDouble) {
    out.add(LaidTile('C', first.a, first.b, const Rect.fromLTWH(-0.5, -1, 1, 2), true));
    leftX = -0.5;
    rightX = 0.5;
  } else {
    out.add(LaidTile('C', first.a, first.b, const Rect.fromLTWH(-1, -0.5, 2, 1), false));
    leftX = -1;
    rightX = 1;
  }
  final r = _arm(out, armR, rightX, 1, 1, halfWidth, 'R');
  final l = _arm(out, armL, leftX, -1, -1, halfWidth, 'L');
  return ChainLayout(out, l, r);
}

/// Places one arm and returns where a further tile would go.
Rect _arm(List<LaidTile> out, List<Placed> arm, double startX, int h0, int v, double w, String prefix) {
  var x = startX;
  var rowY = 0.0;
  var h = h0;
  var afterCorner = false;
  var cornerX = 0.0;
  for (var i = 0; i <= arm.length; i++) {
    final isNext = i == arm.length; // the empty slot for a target
    final p = isNext ? const Placed(-1, -2) : arm[i];
    final dbl = !isNext && p.m == p.o;
    Rect rect;
    LaidTile? tile;
    if (afterCorner) {
      // horizontal tile whose matching half sits right under (or over) the corner tile
      final left = h < 0 ? cornerX - 1 : cornerX;
      rect = Rect.fromLTWH(left, rowY - 0.5, 2, 1);
      if (!isNext) tile = LaidTile('$prefix$i', h < 0 ? p.o : p.m, h < 0 ? p.m : p.o, rect, false);
      x = h < 0 ? left : left + 2;
      afterCorner = false;
    } else {
      final len = dbl ? 1.0 : 2.0;
      final over = h > 0 ? x + len > w : x - len < -w;
      if (over) {
        // the corner: a vertical tile that turns the line
        final cx = h > 0 ? x : x - 1;
        final top = v > 0 ? rowY - 0.5 : rowY - 1.5;
        rect = Rect.fromLTWH(cx, top, 1, 2);
        if (!isNext) tile = LaidTile('$prefix$i', v > 0 ? p.m : p.o, v > 0 ? p.o : p.m, rect, true);
        cornerX = cx;
        rowY += 2.0 * v;
        h = -h;
        afterCorner = true;
      } else if (dbl) {
        rect = Rect.fromLTWH(h > 0 ? x : x - 1, rowY - 1, 1, 2);
        tile = LaidTile('$prefix$i', p.m, p.o, rect, true);
        x += h * 1.0;
      } else {
        rect = Rect.fromLTWH(h > 0 ? x : x - 2, rowY - 0.5, 2, 1);
        if (!isNext) tile = LaidTile('$prefix$i', h > 0 ? p.m : p.o, h > 0 ? p.o : p.m, rect, false);
        x += h * 2.0;
      }
    }
    if (isNext) return rect;
    out.add(tile!);
  }
  return Rect.zero; // not reached
}
