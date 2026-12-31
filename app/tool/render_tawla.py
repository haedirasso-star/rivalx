# The tawla set, modelled and rendered with Blender (python module bpy): an inlaid walnut case in the
# manner of Baghdad's khatam boxes. An original design: star medallions, pearl and brass inlay.
#   board.jpg          the open case from above, 1.62 : 1. One unit = one column of TwGeom (board.dart).
#   ivory.png ebony.png  one checker each, seen from above, transparent, filling 0.90 of the picture.
# python3 render_tawla.py OUT WIDTH SAMPLES [board|pieces]
import bpy, math, os, sys
OUT, WIDTH, SAMPLES = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
WHAT = sys.argv[4] if len(sys.argv) > 4 else 'all'
os.makedirs(OUT, exist_ok=True)
W, H = 16.2, 10.0
FR, TRAY, BAR, FH, HALF = 0.45, 1.15, 1.0, 9.1, 4.1
XL, XB, XR, XT = FR + TRAY, FR + TRAY + 6, FR + TRAY + 7, FR + TRAY + 13
Y0, Y1, YM = FR, FR + FH, H / 2


def scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = SAMPLES
    s.cycles.use_denoising = True
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - High Contrast'
    w = bpy.data.worlds.new('w')
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (1.0, 0.93, 0.84, 1)
    w.node_tree.nodes['Background'].inputs[1].default_value = 0.34
    return s


class M:
    """A small node writer."""
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.t = self.m.node_tree
        self.p = self.t.nodes['Principled BSDF']

    def n(self, kind, **kw):
        x = self.t.nodes.new(kind)
        for k, v in kw.items():
            if k in ('data_type', 'operation', 'bands_direction', 'feature', 'wave_type', 'blend_type'):
                setattr(x, k, v)
            else:
                x.inputs[k.replace('_', ' ')].default_value = v
        return x

    def l(self, a, b):
        self.t.links.new(a, b)

    def ramp(self, src, stops):
        r = self.n('ShaderNodeValToRGB')
        e = r.color_ramp.elements
        while len(e) > 2:
            e.remove(e[0])
        for i, (at, c) in enumerate(stops):
            x = e[i] if i < 2 else e.new(at)
            x.position, x.color = at, (*c, 1)
        self.l(src, r.inputs['Fac'])
        return r


def wood(name, dark, mid, light, along='X', scale=1.0, rough=0.34, coat=0.5, seed=0.0):
    k = M(name)
    tc = k.n('ShaderNodeTexCoord')
    mp = k.n('ShaderNodeMapping')
    mp.inputs['Location'].default_value = (seed * 3.1, seed * 7.7, seed)
    mp.inputs['Scale'].default_value = (0.10, 1, 1) if along == 'X' else (1, 0.10, 1)
    k.l(tc.outputs['Object'], mp.inputs['Vector'])
    # the growth rings, bent by a slow noise; then pores, then a soft cloud of figure
    slow = k.n('ShaderNodeTexNoise', Scale=2.3 * scale, Detail=6.0, Roughness=0.6)
    k.l(mp.outputs['Vector'], slow.inputs['Vector'])
    ring = k.n('ShaderNodeTexWave', bands_direction='Y' if along == 'X' else 'X', Scale=1.15 * scale, Distortion=16.0, Detail=5.0, Detail_Scale=0.9, Detail_Roughness=0.68)
    k.l(mp.outputs['Vector'], ring.inputs['Vector'])
    pore = k.n('ShaderNodeTexNoise', Scale=46.0 * scale, Detail=3.0, Roughness=0.7)
    k.l(mp.outputs['Vector'], pore.inputs['Vector'])
    a = k.n('ShaderNodeMix', data_type='FLOAT', Factor=0.68)
    k.l(ring.outputs['Fac'], a.inputs['A']); k.l(slow.outputs['Fac'], a.inputs['B'])
    b = k.n('ShaderNodeMix', data_type='FLOAT', Factor=0.30)
    k.l(a.outputs['Result'], b.inputs['A']); k.l(pore.outputs['Fac'], b.inputs['B'])
    r = k.ramp(b.outputs['Result'], [(0.24, dark), (0.80, light), (0.50, mid)])
    k.l(r.outputs['Color'], k.p.inputs['Base Color'])
    bump = k.n('ShaderNodeBump', Strength=0.10, Distance=0.02)
    k.l(pore.outputs['Fac'], bump.inputs['Height'])
    k.l(bump.outputs['Normal'], k.p.inputs['Normal'])
    k.p.inputs['Roughness'].default_value = rough
    k.p.inputs['Coat Weight'].default_value = coat
    k.p.inputs['Coat Roughness'].default_value = 0.12
    return k.m


def brass(rough=0.24):
    k = M('brass')
    k.p.inputs['Base Color'].default_value = (0.83, 0.50, 0.15, 1)
    k.p.inputs['Metallic'].default_value = 1
    nz = k.n('ShaderNodeTexNoise', Scale=30.0, Detail=5.0)
    mr = k.n('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value, mr.inputs['To Max'].default_value = rough * 0.7, rough * 1.6
    k.l(nz.outputs['Fac'], mr.inputs['Value']); k.l(mr.outputs[0], k.p.inputs['Roughness'])
    return k.m


def pearl():
    k = M('pearl')
    v = k.n('ShaderNodeTexNoise', Scale=2.6, Detail=5.0, Distortion=1.6)
    r = k.ramp(v.outputs['Fac'], [(0.32, (0.80, 0.70, 0.62)), (0.72, (0.96, 0.93, 0.86)), (0.52, (0.74, 0.84, 0.80))])
    k.l(r.outputs['Color'], k.p.inputs['Base Color'])
    k.p.inputs['Roughness'].default_value = 0.18
    k.p.inputs['Coat Weight'].default_value = 0.8
    return k.m


def velvet(c):
    k = M('velvet')
    nz = k.n('ShaderNodeTexNoise', Scale=160.0, Detail=3.0)
    r = k.ramp(nz.outputs['Fac'], [(0.3, tuple(x * 0.6 for x in c)), (0.7, c)])
    k.l(r.outputs['Color'], k.p.inputs['Base Color'])
    b = k.n('ShaderNodeBump', Strength=0.25, Distance=0.02)
    k.l(nz.outputs['Fac'], b.inputs['Height']); k.l(b.outputs['Normal'], k.p.inputs['Normal'])
    k.p.inputs['Roughness'].default_value = 0.95
    k.p.inputs['Sheen Weight'].default_value = 0.6
    return k.m


def plain(name, c, rough=0.5, coat=0.0):
    k = M(name)
    k.p.inputs['Base Color'].default_value = (*c, 1)
    k.p.inputs['Roughness'].default_value = rough
    k.p.inputs['Coat Weight'].default_value = coat
    return k.m


def slab(pts, z0, z1, m, bevel=0.0, seg=3, holes=()):
    """A flat shape cut out of a plate: outline pts, from z0 up to z1, with softened edges."""
    cu = bpy.data.curves.new('s', 'CURVE')
    cu.dimensions = '2D'
    cu.fill_mode = 'BOTH'
    for ring in (pts, *holes):
        sp = cu.splines.new('POLY')
        sp.points.add(len(ring) - 1)
        for q, (x, y) in zip(sp.points, ring):
            q.co = (x, y, 0, 1)
        sp.use_cyclic_u = True
    b = min(bevel, (z1 - z0) / 2 - 1e-4)
    cu.extrude = (z1 - z0) / 2 - b
    cu.bevel_depth = b
    cu.offset = -b
    cu.bevel_resolution = seg
    o = bpy.data.objects.new('s', cu)
    o.location.z = (z0 + z1) / 2
    bpy.context.collection.objects.link(o)
    cu.materials.append(m)
    return o


def rect(x0, y0, x1, y1, r=0.0, n=6):
    if r <= 0:
        return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    out = []
    for cx, cy, a in ((x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)):
        out += [(cx + r * math.cos(math.radians(a + 90 * i / n)), cy + r * math.sin(math.radians(a + 90 * i / n))) for i in range(n + 1)]
    return out


def circle(cx, cy, r, n=48):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def star(cx, cy, r, points=8, inner=0.765, turn=0.0):
    return [(cx + (r if i % 2 == 0 else r * inner) * math.cos(math.pi * i / points + turn), cy + (r if i % 2 == 0 else r * inner) * math.sin(math.pi * i / points + turn)) for i in range(points * 2)]


def light(at, size, power, color=(1, 0.9, 0.78), shine=1.0):
    d = bpy.data.lights.new('a', 'AREA')
    d.shape = 'RECTANGLE'
    d.size, d.size_y = size
    d.energy, d.color = power, color
    o = bpy.data.objects.new('a', d)
    o.location = at
    o.visible_glossy = shine > 0
    from mathutils import Vector
    o.rotation_euler = (Vector((W / 2, H / 2, 0)) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(o)


def camera(s, cx, cy, width, px, aspect, transparent, path):
    c = bpy.data.cameras.new('c')
    c.type = 'ORTHO'
    c.ortho_scale = width
    o = bpy.data.objects.new('c', c)
    o.location = (cx, cy, 30)
    bpy.context.collection.objects.link(o)
    s.camera = o
    s.render.resolution_x, s.render.resolution_y = px, round(px / aspect)
    s.render.film_transparent = transparent
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)


def board():
    s = scene()
    case = wood('case', (0.030, 0.008, 0.003), (0.105, 0.030, 0.009), (0.24, 0.078, 0.024), 'X', 1.0, 0.28, 0.8, 1)
    casev = wood('casev', (0.030, 0.008, 0.003), (0.105, 0.030, 0.009), (0.24, 0.078, 0.024), 'Y', 1.0, 0.28, 0.8, 2)
    field = [wood('field%d' % i, (0.30, 0.098, 0.020), (0.52, 0.205, 0.048), (0.70, 0.33, 0.095), 'Y', 0.7, 0.36, 0.35, 4 + i * 3) for i in range(2)]
    dark = [wood('dark%d' % i, (0.030, 0.004, 0.002), (0.110, 0.012, 0.005), (0.21, 0.030, 0.011), 'Y', 1.3, 0.30, 0.6, 10 + i) for i in range(3)]
    pale = [wood('pale%d' % i, (0.60, 0.36, 0.13), (0.80, 0.56, 0.26), (0.92, 0.72, 0.42), 'Y', 1.0, 0.32, 0.5, 20 + i) for i in range(3)]
    br, pr, blk = brass(), pearl(), plain('ebony', (0.012, 0.008, 0.006), 0.35, 0.5)
    vel = velvet((0.012, 0.085, 0.070))

    slab(rect(0.1, 0.1, W - 0.1, H - 0.1), -0.9, -0.62, blk)
    # playing fields and velvet trays, at the bottom of the case
    for i, x in enumerate((XL, XR)):
        slab(rect(x - 0.02, Y0 - 0.02, x + 6.02, Y1 + 0.02), -0.3, 0, field[i])
    for x in (FR, XT):
        slab(rect(x - 0.02, Y0 - 0.02, x + TRAY + 0.02, Y1 + 0.02), -0.8, -0.42, vel)
    # rails: the four sides, the walls between tray and field, the bar
    hi = 0.50
    outer = rect(0.02, 0.02, W - 0.02, H - 0.02, 0.22)
    slab(outer, -0.6, hi, case, 0.055, 4, [rect(FR, Y0, W - FR, Y1, 0.03)[::-1]])
    for x in (XL, XT):
        slab(rect(x - 0.065, Y0 - 0.05, x + 0.065, Y1 + 0.05), -0.6, 0.30, casev, 0.045)
    for x0, x1 in ((XB, XB + 0.485), (XB + 0.515, XR)):
        slab(rect(x0, 0.03, x1, H - 0.03), -0.4, hi + 0.015, casev, 0.06, 4)
    # the tray's middle: a wooden bridge with a star on it
    for x in (FR, XT):
        slab(rect(x + 0.03, YM - 0.42, x + TRAY - 0.05, YM + 0.42), -0.6, 0.24, case, 0.05)
        cx = x + TRAY / 2 - 0.01
        slab(star(cx, YM, 0.27), 0.235, 0.252, br, 0.004)
        slab(star(cx, YM, 0.225), 0.24, 0.262, pr, 0.004)
        slab(star(cx, YM, 0.10), 0.25, 0.27, blk, 0.004)

    # khatam: a running band of pearl diamonds and brass triangles, let into the rim
    def band(ax, ay, bx, by, wide=0.15):
        n = max(1, round(math.hypot(bx - ax, by - ay) / 0.2))
        ux, uy = (bx - ax) / n, (by - ay) / n
        L = math.hypot(ux, uy)
        px, py = -uy / L * wide / 2, ux / L * wide / 2
        z = hi + 0.001
        slab([(ax + px * 1.35, ay + py * 1.35), (bx + px * 1.35, by + py * 1.35), (bx - px * 1.35, by - py * 1.35), (ax - px * 1.35, ay - py * 1.35)][::-1], hi - 0.02, z + 0.002, br)
        slab([(ax + px * 1.12, ay + py * 1.12), (bx + px * 1.12, by + py * 1.12), (bx - px * 1.12, by - py * 1.12), (ax - px * 1.12, ay - py * 1.12)][::-1], hi - 0.02, z + 0.005, blk)
        for i in range(n):
            cx, cy = ax + ux * (i + 0.5), ay + uy * (i + 0.5)
            slab([(cx - ux * 0.46, cy - uy * 0.46), (cx - px * 0.95, cy - py * 0.95), (cx + ux * 0.46, cy + uy * 0.46), (cx + px * 0.95, cy + py * 0.95)], z, z + 0.012, pr if i % 2 == 0 else pale[0], 0.003, 1)
    m = 0.225
    for y in (m, H - m):
        band(0.95, y, XB - 0.12, y); band(XR + 0.12, y, W - 0.95, y)
    for x in (m, W - m):
        band(x, 0.95, x, H - 0.95)

    # points: dark cherry and pale maple, each edged with a brass thread
    for col in range(12):
        x = (XL + col) if col < 6 else (XR + col - 6)
        for top in (False, True):
            L = HALF * 0.95
            w, r = 0.46, 0.46
            pts = [(-w, 0.30)] + [(-w * math.cos(a), 0.30 - 0.24 * math.sin(a)) for a in [math.pi * i / 16 for i in range(1, 16)]] + [(w, 0.30), (0.012, L), (-0.012, L)]
            f = (lambda q, k: [(x + 0.5 + a * k, (Y1 - b) if top else (Y0 + b)) for a, b in q])
            edge = f(pts, 1.0)
            ins = [(a * 0.90, 0.34 + (b - 0.30) * 0.955 if b > 0.30 else 0.34 - (0.30 - b) * 0.86) for a, b in pts]
            inn = f(ins, 1.0)
            if top:
                edge, inn = edge[::-1], inn[::-1]
            isdark = (col + (1 if top else 0)) % 2 == 0
            slab(edge, -0.02, 0.012, br, 0.004)
            slab(inn, -0.02, 0.030, dark[col % 3] if isdark else pale[col % 3], 0.010)
            # a small pearl or cherry diamond near the base
            cy = (Y1 - 0.62) if top else (Y0 + 0.62)
            slab([(x + 0.5, cy - 0.20), (x + 0.61, cy), (x + 0.5, cy + 0.20), (x + 0.39, cy)], 0.02, 0.036, br, 0.003)
            slab([(x + 0.5, cy - 0.15), (x + 0.58, cy), (x + 0.5, cy + 0.15), (x + 0.42, cy)], 0.02, 0.042, pr if isdark else dark[0], 0.003)

    # the medallion: an eight-pointed star in a ring, with long leaves to either side
    for x in (XL + 3, XR + 3):
        def leaf(sx, a0, a1, h, z, mt):
            n = 24
            up = [(x + sx * (a0 + (a1 - a0) * i / n), YM + h * math.sin(math.pi * (i / n) ** 0.62)) for i in range(n + 1)]
            dn = [(px, 2 * YM - py) for px, py in up[::-1]][1:-1]
            q = up + dn
            slab(q if sx < 0 else q[::-1], -0.02, z, mt, 0.004)
        for sx in (-1, 1):
            leaf(sx, 0.40, 2.62, 0.20, 0.012, br)
            leaf(sx, 0.44, 2.50, 0.165, 0.020, dark[1])
            leaf(sx, 0.50, 1.95, 0.085, 0.028, pr)
            slab(circle(x + sx * 2.74, YM, 0.045, 20), -0.01, 0.03, br, 0.008)
        slab(circle(x, YM, 0.50), -0.02, 0.016, br, 0.004)
        slab(circle(x, YM, 0.468), -0.02, 0.024, dark[2], 0.004)
        slab(star(x, YM, 0.425), -0.02, 0.030, br, 0.004)
        slab(star(x, YM, 0.392), -0.02, 0.038, pr, 0.004)
        slab(star(x, YM, 0.27, turn=math.pi / 8), -0.02, 0.044, br, 0.003)
        slab(star(x, YM, 0.245, turn=math.pi / 8), -0.02, 0.050, dark[1], 0.003)
        slab(star(x, YM, 0.115), -0.02, 0.058, pr, 0.003)

    # brass: corners, two hinges with their screws
    def screw(cx, cy, z, r=0.05):
        slab(circle(cx, cy, r, 24), z - 0.02, z + 0.022, br, 0.012)
        a = 0.6 + cx * 2.1 + cy
        dx, dy = math.cos(a) * r * 0.8, math.sin(a) * r * 0.8
        nx, ny = -math.sin(a) * 0.008, math.cos(a) * 0.008
        slab([(cx - dx - nx, cy - dy - ny), (cx + dx - nx, cy + dy - ny), (cx + dx + nx, cy + dy + ny), (cx - dx + nx, cy - dy + ny)], z + 0.02, z + 0.0235, blk)
    for fx in (0, 1):
        for fy in (0, 1):
            t = lambda q: [((W - a) if fx else a, (H - b) if fy else b) for a, b in q]
            q = [(0.0, 0.24), (0.07, 0.07), (0.24, 0.0), (0.82, 0.0), (0.74, 0.225), (0.82, 0.40), (0.52, 0.40), (0.40, 0.52), (0.40, 0.82), (0.225, 0.74), (0.0, 0.82)]
            q = t(q)
            slab(q if fx == fy else q[::-1], hi - 0.05, hi + 0.035, br, 0.018)
            for a, b in ((0.60, 0.20), (0.20, 0.60), (0.24, 0.24)):
                screw(*t([(a, b)])[0], hi + 0.035)
    bx = XB + 0.5
    for y in (Y0 + FH * 0.17, Y0 + FH * 0.83):
        slab(rect(bx - 0.36, y - 0.58, bx + 0.36, y + 0.58, 0.07), hi, hi + 0.045, br, 0.016)
        for i in range(5):
            bpy.ops.mesh.primitive_cylinder_add(radius=0.085, depth=0.205, location=(bx, y - 0.44 + i * 0.22, hi + 0.06), rotation=(math.pi / 2, 0, 0), vertices=40)
            o = bpy.context.object
            o.data.materials.append(br)
            b = o.modifiers.new('b', 'BEVEL'); b.width = 0.02; b.segments = 3
            bpy.ops.object.shade_smooth()
        for sx in (-0.235, 0.235):
            for dy in (-0.42, 0, 0.42):
                screw(bx + sx, y + dy, hi + 0.045)

    light((W * 0.12, H * 1.5, 11), (7, 5), 2100, (1, 0.90, 0.76), 0.5)
    light((W * 0.95, H * 0.9, 13), (5, 8), 330, (0.80, 0.88, 1.0), 0.0)
    light((W * 0.5, H * 0.5, 17), (15, 9), 420, (1, 0.95, 0.88), 0.0)
    camera(s, W / 2, H / 2, W, WIDTH, W / H, False, OUT + '/board.png')


def turned(profile, m, n=128):
    """A piece turned on a lathe: (radius, height) from the centre outwards."""
    v, f = [], []
    for r, z in profile:
        v += [(r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n), z) for i in range(n)]
    for k in range(len(profile) - 1):
        for i in range(n):
            j = (i + 1) % n
            f.append((k * n + i, (k + 1) * n + i, (k + 1) * n + j, k * n + j))
    me = bpy.data.meshes.new('t'); me.from_pydata(v, [], f); me.materials.append(m)
    o = bpy.data.objects.new('t', me); bpy.context.collection.objects.link(o)
    for p in me.polygons: p.use_smooth = True
    return o


def pieces():
    for name in ('ivory', 'ebony'):
        s = scene()
        if name == 'ivory':
            body = wood('b', (0.84, 0.74, 0.56), (0.91, 0.84, 0.70), (0.96, 0.92, 0.82), 'X', 1.0, 0.26, 0.9, 3)
            ring = brass(0.2)
        else:
            body = wood('b', (0.006, 0.004, 0.004), (0.018, 0.012, 0.011), (0.050, 0.032, 0.026), 'X', 1.6, 0.24, 0.9, 5)
            ring = brass(0.2)
        # lip, groove with a brass ring let into it, a dished face with two fine grooves, a low button
        p = [(0.0001, 0.215), (0.12, 0.212), (0.19, 0.196), (0.215, 0.176), (0.235, 0.172), (0.25, 0.178), (0.44, 0.186), (0.455, 0.172), (0.475, 0.172), (0.49, 0.187), (0.60, 0.196),
             (0.625, 0.180), (0.70, 0.180), (0.725, 0.225), (0.77, 0.252), (0.86, 0.258), (0.93, 0.238), (0.975, 0.195), (0.997, 0.13), (1.0, 0.05), (0.99, -0.1)]
        turned(p, body)
        turned([(0.632, 0.17), (0.638, 0.196), (0.66, 0.203), (0.685, 0.196), (0.692, 0.17)], ring)
        turned([(0.0001, 0.232), (0.05, 0.228), (0.075, 0.214), (0.082, 0.2)], ring)
        for at, size, pw, c in (((-3.4, 4.2, 4.6), 2.2, 330, (1, 0.94, 0.86)), ((4, 1.5, 5), 3, 60, (0.8, 0.88, 1)), ((0, 0, 8), 5, 130, (1, 0.96, 0.9))):
            d = bpy.data.lights.new('a', 'AREA'); d.size = size; d.energy = pw; d.color = c
            o = bpy.data.objects.new('a', d); o.location = at
            from mathutils import Vector
            o.rotation_euler = (-Vector(at)).to_track_quat('-Z', 'Y').to_euler()
            bpy.context.collection.objects.link(o)
        camera(s, 0, 0, 2 / 0.90, 320, 1, True, OUT + '/' + name + '.png')


if __name__ == '__main__':
    if WHAT in ('all', 'pieces'): pieces()
    if WHAT in ('all', 'board'): board()
