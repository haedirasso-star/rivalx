# The domino set, modelled and rendered with Blender (python module bpy), in the woods, pearl and
# brass of the tawla set (render_tawla.py):
#   table.jpg        the felt table with its inlaid rim, seen from above, 2.1667 : 1.
#   v0..v6 h0..h6    an ivory tile with the same number on both halves, upright and lying down: the
#                    app puts any tile together from two halves. back.png is a tile face down.
# python3 render_domino.py OUT WIDTH SAMPLES [table|tiles]
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import render_tawla as T
from render_tawla import slab, rect, circle, star, wood, brass, pearl, plain, M
from mathutils import Vector
OUT, WIDTH, SAMPLES, WHAT = T.OUT, T.WIDTH, T.SAMPLES, T.WHAT


def area(at, size, power, color, to=(0, 0, 0), shine=True):
    d = bpy.data.lights.new('a', 'AREA'); d.size = size; d.energy = power; d.color = color
    o = bpy.data.objects.new('a', d); o.location = at; o.visible_glossy = shine
    o.rotation_euler = (Vector(to) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(o)


PIPS = {0: [], 1: [(.5, .5)], 2: [(.27, .27), (.73, .73)], 3: [(.27, .27), (.5, .5), (.73, .73)], 4: [(.27, .27), (.73, .27), (.27, .73), (.73, .73)],
        5: [(.27, .27), (.73, .27), (.5, .5), (.27, .73), (.73, .73)], 6: [(.28, .22), (.72, .22), (.28, .5), (.72, .5), (.28, .78), (.72, .78)]}


def ivory():
    k = M('ivory')
    nz = k.n('ShaderNodeTexNoise', Scale=1.6, Detail=4.0, Distortion=0.8)
    r = k.ramp(nz.outputs['Fac'], [(0.3, (0.86, 0.72, 0.47)), (0.72, (0.97, 0.90, 0.72)), (0.5, (0.94, 0.84, 0.62))])
    k.l(r.outputs['Color'], k.p.inputs['Base Color'])
    k.p.inputs['Roughness'].default_value = 0.22
    k.p.inputs['Coat Weight'].default_value = 0.7
    k.p.inputs['Coat Roughness'].default_value = 0.08
    k.p.inputs['Subsurface Weight'].default_value = 0.12
    return k.m


def lit(s):
    area((-3.6, 4.4, 5.0), 2.4, 330, (1, 0.94, 0.85))
    area((4.5, -1.0, 5.5), 3.0, 60, (0.8, 0.88, 1))
    area((0, 0, 9), 6, 150, (1, 0.96, 0.9), shine=False)


def tile(n, lying):
    s = T.scene()
    iv, hole, br = ivory(), plain('hole', (0.010, 0.008, 0.007), 0.25, 0.8), brass(0.2)
    w, h = (2, 1) if lying else (1, 2)
    e = 0.012
    body = slab(rect(-w / 2 + e, -h / 2 + e, w / 2 - e, h / 2 - e, 0.13, 10), 0, 0.42, iv, 0.085, 8)
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    bpy.ops.object.convert(target='MESH')
    body = bpy.context.object
    top, cut = 0.42, []
    for half in (0, 1):
        for a, b in PIPS[n]:
            u, v = 0.06 + 0.88 * a, 0.06 + 0.88 * b
            x, y = (half + v - 1, 0.5 - u) if lying else (u - 0.5, 1 - (half + v))
            bpy.ops.mesh.primitive_uv_sphere_add(radius=0.128, segments=40, ring_count=24, location=(x, y, top + 0.066))
            cut.append(bpy.context.object)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.022, depth=0.74, vertices=20, location=(0, 0, top + 0.004), rotation=(math.pi / 2, 0, 0) if lying else (0, math.pi / 2, 0))
    cut.append(bpy.context.object)
    for c in cut:
        c.data.materials.append(hole)
        m = body.modifiers.new('cut', 'BOOLEAN')
        m.operation, m.object, m.solver, m.material_mode = 'DIFFERENCE', c, 'EXACT', 'TRANSFER'
        c.hide_render = True
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.072, segments=40, ring_count=24, location=(0, 0, top + 0.004))
    pin = bpy.context.object
    pin.scale.z = 0.62
    pin.data.materials.append(br)
    bpy.ops.object.shade_smooth()
    lit(s)
    T.camera(s, 0, 0, max(w, h), 168 * w, w / h, True, '%s/%s%d.png' % (OUT, 'h' if lying else 'v', n))


def back():
    s = T.scene()
    eb = wood('eb', (0.010, 0.005, 0.004), (0.035, 0.014, 0.010), (0.085, 0.036, 0.022), 'Y', 1.6, 0.24, 0.8, 5)
    br, pr = brass(0.2), pearl()
    slab(rect(-0.488, -0.988, 0.488, 0.988, 0.13, 10), 0, 0.42, eb, 0.085, 8)
    z = 0.42
    slab(rect(-0.37, -0.87, 0.37, 0.87, 0.07), z - 0.02, z + 0.006, br, 0.003, 2, [rect(-0.345, -0.845, 0.345, 0.845, 0.055)[::-1]])
    slab(star(0, 0, 0.27), z - 0.02, z + 0.006, br, 0.003)
    slab(star(0, 0, 0.235), z - 0.02, z + 0.012, pr, 0.003)
    slab(star(0, 0, 0.125, turn=math.pi / 8), z - 0.02, z + 0.018, eb, 0.003)
    for y in (-0.56, 0.56):
        slab([(0, y - 0.15), (0.085, y), (0, y + 0.15), (-0.085, y)], z - 0.02, z + 0.006, br, 0.003)
        slab([(0, y - 0.105), (0.058, y), (0, y + 0.105), (-0.058, y)], z - 0.02, z + 0.012, pr, 0.003)
    lit(s)
    T.camera(s, 0, 0, 2, 168, 0.5, True, OUT + '/back.png')


def felt(name, a, b):
    k = M(name)
    tc = k.n('ShaderNodeTexCoord')
    fine = k.n('ShaderNodeTexNoise', Scale=70.0, Detail=5.0, Roughness=0.75)
    big = k.n('ShaderNodeTexNoise', Scale=0.35, Detail=3.0)
    k.l(tc.outputs['Object'], fine.inputs['Vector']); k.l(tc.outputs['Object'], big.inputs['Vector'])
    m = k.n('ShaderNodeMix', data_type='FLOAT', Factor=0.35)
    k.l(fine.outputs['Fac'], m.inputs['A']); k.l(big.outputs['Fac'], m.inputs['B'])
    r = k.ramp(m.outputs['Result'], [(0.32, a), (0.68, b)])
    k.l(r.outputs['Color'], k.p.inputs['Base Color'])
    bump = k.n('ShaderNodeBump', Strength=0.35, Distance=0.015)
    k.l(fine.outputs['Fac'], bump.inputs['Height']); k.l(bump.outputs['Normal'], k.p.inputs['Normal'])
    k.p.inputs['Roughness'].default_value = 0.96
    k.p.inputs['Sheen Weight'].default_value = 0.35
    return k.m


def table():
    W, H = 21.667, 10.0
    s = T.scene()
    c1 = wood('case', (0.030, 0.008, 0.003), (0.105, 0.030, 0.009), (0.24, 0.078, 0.024), 'X', 1.0, 0.28, 0.8, 1)
    c2 = wood('casev', (0.030, 0.008, 0.003), (0.105, 0.030, 0.009), (0.24, 0.078, 0.024), 'Y', 1.0, 0.28, 0.8, 2)
    br, pr, blk, pale = brass(), pearl(), plain('ebony', (0.012, 0.008, 0.006), 0.35, 0.5), wood('pale', (0.60, 0.36, 0.13), (0.80, 0.56, 0.26), (0.92, 0.72, 0.42), 'Y', 1.0, 0.32, 0.5, 20)
    green, deep = felt('felt', (0.004, 0.060, 0.042), (0.012, 0.118, 0.080)), felt('deep', (0.003, 0.043, 0.031), (0.008, 0.085, 0.058))
    F, hi = 0.46, 0.42
    slab(rect(0, 0, W, H), -0.3, 0, green)
    for x0, y0, x1, y1, m in ((0, 0, W, F, c1), (0, H - F, W, H, c1), (0, 0, F, H, c2), (W - F, 0, W, H, c2)):
        slab(rect(x0, y0, x1, y1), -0.3, hi, m, 0.07, 4)
    n = 0
    for ax, ay, bx, by in ((1.0, F / 2, W - 1.0, F / 2), (1.0, H - F / 2, W - 1.0, H - F / 2), (F / 2, 1.0, F / 2, H - 1.0), (W - F / 2, 1.0, W - F / 2, H - 1.0)):
        k = round(math.hypot(bx - ax, by - ay) / 0.21)
        ux, uy = (bx - ax) / k, (by - ay) / k
        L = math.hypot(ux, uy); px, py = -uy / L * 0.075, ux / L * 0.075
        for g, z, mt in ((1.35, 0.002, br), (1.12, 0.005, blk)):
            slab([(ax + px * g, ay + py * g), (bx + px * g, by + py * g), (bx - px * g, by - py * g), (ax - px * g, ay - py * g)][::-1], hi - 0.02, hi + z, mt)
        for i in range(k):
            cx, cy = ax + ux * (i + 0.5), ay + uy * (i + 0.5)
            slab([(cx - ux * 0.46, cy - uy * 0.46), (cx - px * 0.95, cy - py * 0.95), (cx + ux * 0.46, cy + uy * 0.46), (cx + px * 0.95, cy + py * 0.95)], hi, hi + 0.012, pr if i % 2 == 0 else pale, 0.003, 1)
    for fx in (0, 1):
        for fy in (0, 1):
            q = [(0.0, 0.0), (0.86, 0.0), (0.78, 0.23), (0.86, 0.42), (0.55, 0.42), (0.42, 0.55), (0.42, 0.86), (0.23, 0.78), (0.0, 0.86)]
            q = [((W - a) if fx else a, (H - b) if fy else b) for a, b in q]
            slab(q if fx == fy else q[::-1], hi - 0.05, hi + 0.035, br, 0.018)
    # a brass thread around the felt and, in the middle, a star woven darker into it
    i, r = F + 0.34, 0.5
    slab(rect(i, i, W - i, H - i, r, 12), -0.02, 0.010, br, 0.003, 2, [rect(i + 0.028, i + 0.028, W - i - 0.028, H - i - 0.028, r - 0.028, 12)[::-1]])
    cx, cy = W / 2, H / 2
    for rad, tn, z, mt in ((2.5, 0, 0.006, deep), (1.9, 0, 0.010, green), (1.72, math.pi / 8, 0.014, deep), (1.05, 0, 0.018, green), (0.62, math.pi / 8, 0.022, deep)):
        slab(star(cx, cy, rad, turn=tn), -0.02, z, mt)
    T.light((W * 0.14, H * 1.45, 12), (8, 6), 2500, (1, 0.90, 0.76), 0.5)
    T.light((W * 0.55, H * 0.55, 15), (12, 6), 1150, (1, 0.95, 0.88), 0)
    T.camera(s, W / 2, H / 2, W, WIDTH, W / H, False, OUT + '/table.png')


if WHAT in ('all', 'tiles'):
    for n in range(7):
        tile(n, False); tile(n, True)
    back()
if WHAT in ('all', 'table'): table()
