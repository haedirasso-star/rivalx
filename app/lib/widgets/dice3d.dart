import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

import 'baked.dart';

// Real dice: a small rigid-body simulation (gravity, bounces on the floor and the walls,
// friction, spin, dice knocking each other) drawn as lit 3D cubes in perspective.
//
// The server decides the numbers. The throw is simulated first, then the faces of each die are
// labelled so that the face which really ends up on top carries the server's number (with
// opposite faces still adding up to 7). What the player sees is a free, physical throw.

class _V {
  const _V(this.x, this.y, this.z);
  final double x, y, z;
  _V operator +(_V o) => _V(x + o.x, y + o.y, z + o.z);
  _V operator -(_V o) => _V(x - o.x, y - o.y, z - o.z);
  _V operator *(double k) => _V(x * k, y * k, z * k);
  double dot(_V o) => x * o.x + y * o.y + z * o.z;
  _V cross(_V o) => _V(y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x);
  double get len => math.sqrt(x * x + y * y + z * z);
  _V get unit => len == 0 ? this : this * (1 / len);
}

/// Rotation as a 3×3 matrix (rows), kept orthonormal.
class _M {
  _M(this.m);
  final List<double> m;
  _V apply(_V v) => _V(m[0] * v.x + m[1] * v.y + m[2] * v.z, m[3] * v.x + m[4] * v.y + m[5] * v.z, m[6] * v.x + m[7] * v.y + m[8] * v.z);
  _V applyT(_V v) => _V(m[0] * v.x + m[3] * v.y + m[6] * v.z, m[1] * v.x + m[4] * v.y + m[7] * v.z, m[2] * v.x + m[5] * v.y + m[8] * v.z);
  _M mul(_M o) {
    final r = List<double>.filled(9, 0);
    for (var i = 0; i < 3; i++) {
      for (var j = 0; j < 3; j++) {
        r[i * 3 + j] = m[i * 3] * o.m[j] + m[i * 3 + 1] * o.m[3 + j] + m[i * 3 + 2] * o.m[6 + j];
      }
    }
    return _M(r);
  }

  /// Rotation by angle around unit axis (Rodrigues).
  static _M axis(_V a, double t) {
    final c = math.cos(t), s = math.sin(t), k = 1 - c;
    return _M([
      c + a.x * a.x * k, a.x * a.y * k - a.z * s, a.x * a.z * k + a.y * s, //
      a.y * a.x * k + a.z * s, c + a.y * a.y * k, a.y * a.z * k - a.x * s, //
      a.z * a.x * k - a.y * s, a.z * a.y * k + a.x * s, c + a.z * a.z * k,
    ]);
  }

  _M orthonormal() {
    var x = _V(m[0], m[3], m[6]).unit;
    var y = _V(m[1], m[4], m[7]);
    y = (y - x * x.dot(y)).unit;
    final z = x.cross(y);
    return _M([x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z]);
  }
}

// face normals in the die's own frame, and the number each carries before relabelling
const _faceN = [_V(0, 0, 1), _V(0, 0, -1), _V(1, 0, 0), _V(-1, 0, 0), _V(0, 1, 0), _V(0, -1, 0)];
const _baseLabel = [1, 6, 2, 5, 3, 4];

class _Die {
  _Die(this.p, this.v, this.w, this.r);
  _V p, v, w; // centre, velocity, angular velocity (world)
  _M r; // orientation: local -> world
  int sleep = 0; // frames spent at rest; asleep (frozen) from 10
}

/// One recorded moment of a die.
class _Frame {
  _Frame(this.p, this.r);
  final _V p;
  final _M r;
}

/// The whole throw, simulated in advance: frames for each die, and the faces' numbers.
class DiceThrowPlan {
  DiceThrowPlan._(this.frames, this.labels, this.impacts, this.size);
  final List<List<_Frame>> frames; // [die][frame] at 120 frames a second
  final List<List<int>> labels; // [die][face] number shown on each face
  final List<double> impacts; // seconds at which a die hits the floor hard (for sound)
  final double size;
  int get length => frames.isEmpty ? 0 : frames[0].length;

  /// Simulates a throw inside [area] (the thrower's part of the board), entering from [from]
  /// (a side: left/right/top/bottom) so it rolls across the felt and stops with [values] up.
  /// With [start] and [aim], the dice leave from that point (e.g. a dice cup) towards [aim].
  static DiceThrowPlan simulate({
    required Rect area,
    required AxisDirection from,
    required List<int> values,
    required double size,
    int? seed,
    Offset? start,
    Offset? aim,
  }) {
    final rnd = math.Random(seed);
    final n = values.length;
    final dice = <_Die>[];
    for (var i = 0; i < n; i++) {
      final spread = (i - (n - 1) / 2) * size * 1.6;
      late _V p, v;
      final speed = area.shortestSide * (1.9 + rnd.nextDouble() * 0.6);
      switch (from) {
        case AxisDirection.right:
          p = _V(area.right - size, area.center.dy + spread, size * 2.6);
          v = _V(-speed, (rnd.nextDouble() - 0.5) * speed * 0.35, size * 2);
        case AxisDirection.left:
          p = _V(area.left + size, area.center.dy + spread, size * 2.6);
          v = _V(speed, (rnd.nextDouble() - 0.5) * speed * 0.35, size * 2);
        case AxisDirection.down:
          p = _V(area.center.dx + spread, area.bottom - size, size * 2.6);
          v = _V((rnd.nextDouble() - 0.5) * speed * 0.35, -speed, size * 2);
        case AxisDirection.up:
          p = _V(area.center.dx + spread, area.top + size, size * 2.6);
          v = _V((rnd.nextDouble() - 0.5) * speed * 0.35, speed, size * 2);
      }
      if (start != null && aim != null) {
        final dir = aim - start;
        final u = dir / dir.distance;
        final side = Offset(-u.dy, u.dx) * ((i - (n - 1) / 2) * size * 1.3);
        p = _V(start.dx + side.dx, start.dy + side.dy, size * 2.2);
        final sp = dir.distance * (2.1 + rnd.nextDouble() * 0.5);
        v = _V(u.dx * sp + (rnd.nextDouble() - .5) * sp * 0.25, u.dy * sp + (rnd.nextDouble() - .5) * sp * 0.25, size * 3);
      }
      final w = _V((rnd.nextDouble() - .5) * 34, (rnd.nextDouble() - .5) * 34, (rnd.nextDouble() - .5) * 18);
      final r = _M.axis(_V(rnd.nextDouble() - .5, rnd.nextDouble() - .5, rnd.nextDouble() - .5).unit, rnd.nextDouble() * math.pi * 2);
      dice.add(_Die(p, v, w, r));
    }
    final frames = List.generate(n, (_) => <_Frame>[]);
    final impacts = <double>[];
    const dt = 1 / 120;
    final g = size * 70.0; // gravity, scaled to the dice
    final mass = 1.0;
    final inertia = mass * size * size / 6;
    final half = size / 2;
    final corners = [
      for (final sx in [-1.0, 1.0])
        for (final sy in [-1.0, 1.0])
          for (final sz in [-1.0, 1.0]) _V(sx * half, sy * half, sz * half)
    ];
    var still = 0;
    for (var step = 0; step < 120 * 4 && still < 18; step++) {
      for (final d in dice) {
        if (d.sleep >= 10) continue;
        d.v = d.v + const _V(0, 0, -1) * (g * dt);
        d.p = d.p + d.v * dt;
        final wl = d.w.len;
        if (wl > 1e-6) d.r = _M.axis(d.w * (1 / wl), wl * dt).mul(d.r).orthonormal();
        // contacts: floor and the four walls, at the corners
        for (final c in corners) {
          final rc = d.r.apply(c);
          final wp = d.p + rc;
          final contacts = <(_V, double)>[];
          if (wp.z < 0) contacts.add((const _V(0, 0, 1), -wp.z));
          if (wp.x < area.left) contacts.add((const _V(1, 0, 0), area.left - wp.x));
          if (wp.x > area.right) contacts.add((const _V(-1, 0, 0), wp.x - area.right));
          if (wp.y < area.top) contacts.add((const _V(0, 1, 0), area.top - wp.y));
          if (wp.y > area.bottom) contacts.add((const _V(0, -1, 0), wp.y - area.bottom));
          for (final (nrm, depth) in contacts) {
            d.p = d.p + nrm * depth; // push out
            final vel = d.v + d.w.cross(rc);
            final vn = vel.dot(nrm);
            if (vn >= 0) continue;
            final floor = nrm.z == 1;
            final e = floor ? (vn < -size * 6 ? 0.32 : 0.05) : 0.45;
            final rxn = rc.cross(nrm);
            final j = -(1 + e) * vn / (1 / mass + rxn.dot(rxn) / inertia);
            d.v = d.v + nrm * (j / mass);
            d.w = d.w + rxn * (j / inertia);
            if (floor && vn < -size * 9) impacts.add(step * dt);
            // friction against the felt
            final vt = vel - nrm * vn;
            final vtl = vt.len;
            if (vtl > 1e-6) {
              final t = vt * (1 / vtl);
              final rxt = rc.cross(t);
              var jt = -vtl / (1 / mass + rxt.dot(rxt) / inertia);
              final maxF = 0.42 * j;
              if (jt.abs() > maxF) jt = -maxF;
              d.v = d.v + t * (jt / mass);
              d.w = d.w + rxt * (jt / inertia);
            }
          }
        }
        // rolling resistance, and a die nearly at rest stops jittering and goes to sleep
        final flat = math.sqrt(d.v.x * d.v.x + d.v.y * d.v.y);
        if (d.p.z < half * 1.05) {
          d.w = d.w * 0.985;
          d.v = _V(d.v.x * 0.992, d.v.y * 0.992, d.v.z);
          if (flat < size * 1.5 && d.w.len < 4) {
            d.w = d.w * 0.85;
            d.v = _V(d.v.x * 0.9, d.v.y * 0.9, d.v.z);
          }
        }
        d.sleep = d.p.z < half * 1.08 && flat < size * 0.6 && d.w.len < 1.5 ? d.sleep + 1 : 0;
        if (d.sleep >= 10) {
          d.v = const _V(0, 0, 0);
          d.w = const _V(0, 0, 0);
        }
      }
      // dice knock each other (as spheres, enough for two dice)
      for (var a = 0; a < n; a++) {
        for (var b = a + 1; b < n; b++) {
          final dlt = dice[b].p - dice[a].p;
          final dist = dlt.len;
          final minD = size * 1.12;
          if (dist < minD && dist > 1e-6) {
            final nrm = dlt * (1 / dist);
            final push = (minD - dist) / 2;
            dice[a].p = dice[a].p - nrm * push;
            dice[b].p = dice[b].p + nrm * push;
            final rv = (dice[b].v - dice[a].v).dot(nrm);
            if (rv < 0) {
              final j = -(1.4) * rv / 2;
              dice[a].v = dice[a].v - nrm * j;
              dice[b].v = dice[b].v + nrm * j;
              dice[a].w = dice[a].w + const _V(0, 0, 1) * (j / size * 0.6);
              dice[b].w = dice[b].w - const _V(0, 0, 1) * (j / size * 0.6);
            }
          }
        }
      }
      var allStill = true;
      for (var i = 0; i < n; i++) {
        final d = dice[i];
        frames[i].add(_Frame(d.p, d.r));
        if (d.sleep < 10) allStill = false;
      }
      still = allStill ? still + 1 : 0;
    }
    // settle: turn each die the last little way to lie flat on its nearest face
    final labels = <List<int>>[];
    for (var i = 0; i < n; i++) {
      final last = frames[i].last;
      var best = 0;
      var bestUp = -2.0;
      for (var f = 0; f < 6; f++) {
        final up = last.r.apply(_faceN[f]).z;
        if (up > bestUp) {
          bestUp = up;
          best = f;
        }
      }
      final cur = last.r;
      final wn = cur.apply(_faceN[best]);
      final axis = wn.cross(const _V(0, 0, 1));
      final ang = math.acos(wn.z.clamp(-1.0, 1.0));
      for (var k = 1; k <= 14; k++) {
        final t = Curves.easeOut.transform(k / 14);
        final r = axis.len < 1e-6 ? cur : _M.axis(axis.unit, ang * t).mul(cur).orthonormal();
        frames[i].add(_Frame(_V(last.p.x, last.p.y, half), r));
      }
      labels.add(_labelsFor(best, values[i]));
    }
    final total = frames.map((f) => f.length).reduce(math.max);
    for (final f in frames) {
      while (f.length < total) {
        f.add(f.last);
      }
    }
    return DiceThrowPlan._(frames, labels, impacts, size);
  }

  /// Numbers for the six faces so that face [top] shows [value], opposite faces adding to 7.
  static List<int> _labelsFor(int top, int value) {
    // the 24 rotations of a cube as signed permutation matrices
    for (final perm in const [
      [0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [2, 1, 0], [1, 0, 2],
    ]) {
      for (var signs = 0; signs < 8; signs++) {
        final sgn = [(signs & 1) == 0 ? 1.0 : -1.0, (signs & 2) == 0 ? 1.0 : -1.0, (signs & 4) == 0 ? 1.0 : -1.0];
        final m = List<double>.filled(9, 0);
        for (var r = 0; r < 3; r++) {
          m[r * 3 + perm[r]] = sgn[r];
        }
        final rot = _M(m);
        final det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
        if (det < 0) continue;
        final src = _baseLabel.indexOf(value);
        final to = rot.apply(_faceN[src]);
        if ((to - _faceN[top]).len > 1e-6) continue;
        // face f now shows the base number of the face that rotates onto it
        return [
          for (var f = 0; f < 6; f++)
            _baseLabel[[for (var k = 0; k < 6; k++) k].firstWhere((k) => (rot.apply(_faceN[k]) - _faceN[f]).len < 1e-6)]
        ];
      }
    }
    return List.of(_baseLabel);
  }
}

/// Plays a [DiceThrowPlan]: dice tumble across [area] and come to rest. [dim] fades dice that
/// were already used. Calls [onImpact] when a die lands hard (for a sound or a buzz).
class DiceThrowView extends StatefulWidget {
  const DiceThrowView({super.key, required this.plan, this.dim = const [], this.onImpact, this.onSettled, this.camera = 1600});
  final DiceThrowPlan plan;
  final List<bool> dim;
  final VoidCallback? onImpact;
  final VoidCallback? onSettled;
  final double camera; // how high the eye is above the felt, for perspective
  @override
  State<DiceThrowView> createState() => _DiceThrowViewState();
}

class _DiceThrowViewState extends State<DiceThrowView> with SingleTickerProviderStateMixin {
  late final Ticker _ticker = createTicker(_tick);
  final _frame = ValueNotifier(0);
  int _nextImpact = 0;
  bool _done = false;

  @override
  void initState() {
    super.initState();
    _ticker.start();
  }

  @override
  void didUpdateWidget(DiceThrowView old) {
    super.didUpdateWidget(old);
    if (!identical(old.plan, widget.plan)) {
      _frame.value = 0;
      _nextImpact = 0;
      _done = false;
      _ticker
        ..stop()
        ..start();
    }
  }

  void _tick(Duration t) {
    final f = (t.inMicroseconds / 1e6 * 120).floor();
    final plan = widget.plan;
    while (_nextImpact < plan.impacts.length && plan.impacts[_nextImpact] * 120 <= f) {
      if (_nextImpact == 0 || plan.impacts[_nextImpact] - plan.impacts[_nextImpact - 1] > 0.12) widget.onImpact?.call();
      _nextImpact++;
    }
    if (f >= plan.length - 1) {
      _ticker.stop();
      _frame.value = plan.length - 1;
      if (!_done) {
        _done = true;
        widget.onSettled?.call();
      }
      return;
    }
    _frame.value = f;
  }

  @override
  void dispose() {
    _ticker.dispose();
    _frame.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IgnorePointer(
        // only the dice are drawn again while they roll, nothing is rebuilt
        child: RepaintBoundary(child: CustomPaint(size: Size.infinite, painter: _DicePainter(widget.plan, _frame, widget.dim, widget.camera))),
      );
}

class _DicePainter extends CustomPainter {
  _DicePainter(this.plan, this.at, this.dim, this.camera) : super(repaint: at);
  final DiceThrowPlan plan;
  final ValueNotifier<int> at;
  final List<bool> dim;
  final double camera;

  static const _light = _V(-0.35, -0.55, 0.76);

  // pips on a face, in the face's own 2D coordinates (-0.5..0.5)
  static const _pips = {
    1: [[0.0, 0.0]],
    2: [[-0.24, -0.24], [0.24, 0.24]],
    3: [[-0.25, -0.25], [0.0, 0.0], [0.25, 0.25]],
    4: [[-0.24, -0.24], [0.24, -0.24], [-0.24, 0.24], [0.24, 0.24]],
    5: [[-0.25, -0.25], [0.25, -0.25], [0.0, 0.0], [-0.25, 0.25], [0.25, 0.25]],
    6: [[-0.24, -0.27], [0.24, -0.27], [-0.24, 0.0], [0.24, 0.0], [-0.24, 0.27], [0.24, 0.27]],
  };

  @override
  void paint(Canvas canvas, Size size) {
    final frame = at.value;
    final cam = Offset(size.width / 2, size.height / 2);
    Offset proj(_V p) {
      final k = camera / (camera - p.z);
      return Offset(cam.dx + (p.x - cam.dx) * k, cam.dy + (p.y - cam.dy) * k);
    }

    final h = plan.size / 2;
    // shadows first, cast away from the light and softened with height
    for (var i = 0; i < plan.frames.length; i++) {
      final f = plan.frames[i][math.min(frame, plan.frames[i].length - 1)];
      final lift = f.p.z - h;
      final c = Offset(f.p.x + lift * 0.45 + plan.size * 0.12, f.p.y + lift * 0.6 + plan.size * 0.16);
      // a soft round picture kept once, stretched and faded: no blur to work out while dice fly
      final soft = 1 + (lift / plan.size).clamp(0.0, 3.0) * 0.32;
      Baked.draw(
        canvas,
        'die_shadow',
        const Size.square(64),
        1,
        (cv, s) => cv.drawCircle(s.center(Offset.zero), 32, Paint()..maskFilter = const MaskFilter.blur(BlurStyle.normal, 5)),
        pad: 16,
        into: Rect.fromCenter(center: c, width: plan.size * 1.25 * soft, height: plan.size * 1.15 * soft),
        alpha: ((120 - (lift / plan.size * 30)).clamp(25, 120)) / 255,
      );
    }
    // dice, lower ones first
    final order = [for (var i = 0; i < plan.frames.length; i++) i]
      ..sort((a, b) => plan.frames[a][math.min(frame, plan.frames[a].length - 1)].p.z.compareTo(plan.frames[b][math.min(frame, plan.frames[b].length - 1)].p.z));
    for (final i in order) {
      final f = plan.frames[i][math.min(frame, plan.frames[i].length - 1)];
      final faded = i < dim.length && dim[i];
      final faces = <(double, int)>[];
      for (var k = 0; k < 6; k++) {
        final n = f.r.apply(_faceN[k]);
        final centre = f.p + n * h;
        final toEye = (_V(cam.dx, cam.dy, camera) - centre).unit;
        if (n.dot(toEye) > 0.02) faces.add((centre.z, k));
      }
      faces.sort((a, b) => a.$1.compareTo(b.$1));
      for (final (_, k) in faces) {
        final n = f.r.apply(_faceN[k]);
        // two axes across the face
        final a = f.r.apply(_faceN[k].z != 0 ? const _V(1, 0, 0) : const _V(0, 0, 1));
        final b = n.cross(a);
        final centre = f.p + n * h;
        Offset at(double u, double v) => proj(centre + a * (u * plan.size) + b * (v * plan.size));
        final shade = (0.42 + 0.58 * math.max(0.0, n.dot(_light.unit))).clamp(0.0, 1.0);
        Color tint(Color c) => Color.fromARGB(255, (c.r * 255 * shade).round(), (c.g * 255 * shade).round(), (c.b * 255 * shade).round());
        // a face with well-rounded corners (a casino die's edges are softly rounded)
        const r = 0.2;
        final path = Path()..moveTo(at(-0.5 + r, -0.5).dx, at(-0.5 + r, -0.5).dy);
        void edge(double u0, double v0, double cu, double cv, double u1, double v1) {
          final a0 = at(u0, v0), c = at(cu, cv), a1 = at(u1, v1);
          path.lineTo(a0.dx, a0.dy);
          path.quadraticBezierTo(c.dx, c.dy, a1.dx, a1.dy);
        }

        edge(0.5 - r, -0.5, 0.5, -0.5, 0.5, -0.5 + r);
        edge(0.5, 0.5 - r, 0.5, 0.5, 0.5 - r, 0.5);
        edge(-0.5 + r, 0.5, -0.5, 0.5, -0.5, 0.5 - r);
        edge(-0.5, -0.5 + r, -0.5, -0.5, -0.5 + r, -0.5);
        path.close();
        // warm ivory, a little lighter in the middle of the face
        final mid = at(0, 0);
        final reach = (at(0.5, 0.5) - mid).distance;
        canvas.drawPath(
          path,
          Paint()
            ..shader = RadialGradient(colors: [tint(const Color(0xFFFFFBF2)), tint(const Color(0xFFEDE3CF))], stops: const [0.2, 1])
                .createShader(Rect.fromCircle(center: mid, radius: reach)),
        );
        canvas.drawPath(path, Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = plan.size * 0.035
          ..strokeJoin = StrokeJoin.round
          ..color = tint(const Color(0xFFC9BDA5)));
        // pips, drilled in: a dark hole with a soft lower highlight
        final value = plan.labels[i][k];
        for (final pp in _pips[value]!) {
          final pc = at(pp[0], pp[1]);
          final px = at(pp[0] + 0.08, pp[1]);
          final py = at(pp[0], pp[1] + 0.08);
          final rect = Rect.fromCenter(center: pc, width: (px - pc).distance * 2, height: (py - pc).distance * 2);
          final red = value == 1;
          canvas.drawOval(rect.inflate(rect.width * 0.08), Paint()..color = tint(const Color(0xFFD6CAB2)));
          canvas.drawOval(rect, Paint()..color = red ? const Color(0xFFA81E1E) : const Color(0xFF111114));
          canvas.drawOval(
            Rect.fromCenter(center: rect.center + Offset(rect.width * 0.12, rect.height * 0.16), width: rect.width * 0.5, height: rect.height * 0.32),
            Paint()..color = (red ? const Color(0x55FF9A9A) : const Color(0x33FFFFFF)),
          );
        }
      }
      if (faded) {
        final c = proj(f.p);
        canvas.drawCircle(c, plan.size * 0.78, Paint()
          ..color = const Color(0x66000000)
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4));
      }
    }
  }

  @override
  bool shouldRepaint(_DicePainter old) => !identical(old.plan, plan) || old.dim != dim;
}
