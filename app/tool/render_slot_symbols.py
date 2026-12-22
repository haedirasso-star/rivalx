# Renders the fruit slot's symbols with Blender (Cycles): glossy, realistic 3D, transparent
# background, one PNG each: cherry lemon orange grapes melon bell star gem seven.
import bpy, bmesh, math, sys, os
from mathutils import Vector

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else '/tmp/slot_out'
ONLY = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv else []
os.makedirs(OUT, exist_ok=True)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 64
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.render.resolution_x = sc.render.resolution_y = 384
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    w = bpy.data.worlds.new('w')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.5, 0.5, 0.55, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.25
    sc.world = w
    # key, fill, rim: studio lighting for glossy symbols
    for loc, e, size, col in (((-3, -4, 6), 600, 3, (1, 0.97, 0.92)), ((4, -3, 2), 200, 4, (0.9, 0.95, 1)), ((0, 5, 4), 600, 2, (1, 1, 1))):
        bpy.ops.object.light_add(type='AREA', location=loc)
        L = bpy.context.object
        L.data.energy = e
        L.data.size = size
        L.data.color = col
        L.rotation_euler = (Vector((0, 0, 0)) - L.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add(location=(0, -9, 0.4))
    c = bpy.context.object
    c.data.lens = 85
    c.rotation_euler = (Vector((0, 0, 0)) - c.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = c
    return sc


def mat(name, color, rough=0.25, metal=0.0, coat=0.6, sss=0.0, transmission=0.0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = 0.05
    if sss:
        p.inputs['Subsurface Weight'].default_value = sss
        p.inputs['Subsurface Radius'].default_value = (1.0, 0.3, 0.2)
        p.inputs['Subsurface Scale'].default_value = 0.08
    if transmission:
        p.inputs['Transmission Weight'].default_value = transmission
        p.inputs['IOR'].default_value = ior
    return m


def bump(m, scale, strength, kind='noise'):
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n['Principled BSDF']
    t = n.new('ShaderNodeTexVoronoi' if kind == 'voronoi' else 'ShaderNodeTexNoise')
    t.inputs['Scale'].default_value = scale
    b = n.new('ShaderNodeBump')
    b.inputs['Strength'].default_value = strength
    l.new(t.outputs['Distance' if kind == 'voronoi' else 'Fac'], b.inputs['Height'])
    l.new(b.outputs['Normal'], p.inputs['Normal'])


def smooth(o, sub=2):
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.shade_smooth()
    if sub:
        s = o.modifiers.new('sub', 'SUBSURF')
        s.levels = s.render_levels = sub


def sphere(loc, r, m, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=48, ring_count=24)
    o = bpy.context.object
    o.scale = scale
    o.data.materials.append(m)
    smooth(o, 1)
    return o


def tube(points, radius, m):
    cu = bpy.data.curves.new('c', 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = 6
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(points) - 1)
    for bp, pt in zip(sp.bezier_points, points):
        bp.co = pt
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
    o = bpy.data.objects.new('tube', cu)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    return o


def leaf(loc, rot, size, m):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=size, location=loc, segments=32, ring_count=16)
    o = bpy.context.object
    o.scale = (1.0, 0.12, 0.45)
    o.rotation_euler = rot
    o.data.materials.append(m)
    smooth(o, 1)
    return o


def render(name):
    bpy.context.scene.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)


GREEN = mat('stem', (0.12, 0.35, 0.06), 0.45, coat=0.2)


def cherry():
    red = mat('cherry', (0.55, 0.01, 0.02), 0.18, coat=1.0, sss=0.2)
    sphere((-0.62, 0, -0.55), 0.78, red)
    sphere((0.62, 0.15, -0.65), 0.74, red)
    stem = mat('stem2', (0.2, 0.38, 0.08), 0.5, coat=0.1)
    tube([(-0.6, 0, 0.15), (-0.3, 0, 0.9), (0.15, 0, 1.45)], 0.05, stem)
    tube([(0.62, 0.15, 0.0), (0.45, 0.1, 0.8), (0.15, 0, 1.45)], 0.05, stem)
    lf = mat('leaf', (0.08, 0.42, 0.06), 0.35, coat=0.5)
    leaf((0.55, 0, 1.45), (0, math.radians(-20), math.radians(0)), 0.55, lf)


def lemon():
    y = mat('lemon', (1.0, 0.82, 0.0), 0.3, coat=0.5, sss=0.05)
    bump(y, 60, 0.15, 'voronoi')
    o = sphere((0, 0, 0), 1.0, y, (1.35, 0.95, 0.95))
    o.rotation_euler = (0, math.radians(-25), 0)
    for sx in (-1, 1):
        bpy.ops.mesh.primitive_cone_add(radius1=0.22, radius2=0.02, depth=0.4, location=(sx * 1.38 * math.cos(math.radians(25)), 0, sx * 1.38 * math.sin(math.radians(25))))
        c = bpy.context.object
        c.rotation_euler = (0, math.radians(90 * sx - 25), 0)
        c.data.materials.append(y)
        smooth(c, 1)


def orange():
    o_ = mat('orange', (1.0, 0.36, 0.0), 0.35, coat=0.45, sss=0.05)
    bump(o_, 70, 0.2, 'voronoi')
    sphere((0, 0, -0.1), 1.15, o_, (1, 1, 0.95))
    sphere((0, -0.05, 1.02), 0.12, GREEN, (1, 1, 0.5))
    lf = mat('leaf', (0.1, 0.45, 0.08), 0.35, coat=0.5)
    leaf((0.42, -0.05, 1.12), (0, math.radians(-15), 0), 0.42, lf)


def grapes():
    g = mat('grape', (0.18, 0.02, 0.32), 0.22, coat=1.0, sss=0.25)
    rows = [(4, 0.9), (4, 0.45), (3, 0.0), (3, -0.45), (2, -0.9), (1, -1.3)]
    r = 0.36
    for k, (n, z) in enumerate(rows):
        for i in range(n):
            x = (i - (n - 1) / 2) * r * 1.75
            y = -0.15 if (i + k) % 2 else 0.12
            sphere((x, y, z), r * (1.0 - 0.03 * k), g)
    tube([(0, 0, 1.2), (0.1, 0, 1.55), (0.3, 0, 1.75)], 0.06, mat('gstem', (0.3, 0.22, 0.08), 0.6, coat=0))
    lf = mat('leaf', (0.1, 0.45, 0.08), 0.35, coat=0.5)
    leaf((-0.45, 0.05, 1.45), (0, math.radians(20), 0), 0.55, lf)


def melon():
    # a whole watermelon with dark stripes
    m = bpy.data.materials.new('melon')
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n['Principled BSDF']
    tc = n.new('ShaderNodeTexCoord')
    wave = n.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'X'
    wave.inputs['Scale'].default_value = 3.2
    wave.inputs['Distortion'].default_value = 9
    wave.inputs['Detail'].default_value = 4
    l.new(tc.outputs['Object'], wave.inputs['Vector'])
    ramp = n.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.42
    ramp.color_ramp.elements[0].color = (0.03, 0.16, 0.03, 1)
    ramp.color_ramp.elements[1].position = 0.58
    ramp.color_ramp.elements[1].color = (0.25, 0.6, 0.15, 1)
    l.new(wave.outputs['Fac'], ramp.inputs['Fac'])
    l.new(ramp.outputs['Color'], p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = 0.3
    p.inputs['Coat Weight'].default_value = 0.7
    o = sphere((0, 0, 0), 1.0, m, (1.35, 1.05, 1.05))
    o.rotation_euler = (0, math.radians(-20), 0)
    sphere((-1.28, 0, 0.45), 0.08, mat('mstem', (0.35, 0.3, 0.1), 0.6, coat=0), (1, 1, 1))


def bell():
    gold = mat('gold', (1.0, 0.72, 0.18), 0.18, metal=1.0, coat=0.3)
    # profile turned around the vertical axis
    prof = [(0.0, 1.05), (0.25, 1.02), (0.42, 0.85), (0.5, 0.5), (0.58, 0.05), (0.78, -0.45), (1.12, -0.82), (1.18, -0.95), (1.05, -0.98), (0.0, -0.98)]
    bm = bmesh.new()
    seg = 64
    rings = []
    for j in range(seg):
        a = 2 * math.pi * j / seg
        rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for r, z in prof])
    for j in range(seg):
        A, B = rings[j], rings[(j + 1) % seg]
        for i in range(len(prof) - 1):
            bm.faces.new((A[i], A[i + 1], B[i + 1], B[i]))
    me = bpy.data.meshes.new('bell')
    bm.to_mesh(me)
    o = bpy.data.objects.new('bell', me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(gold)
    smooth(o, 1)
    sphere((0, -0.05, -1.08), 0.25, gold)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.22, minor_radius=0.07, location=(0, 0, 1.18), rotation=(math.radians(90), 0, 0))
    t = bpy.context.object
    t.data.materials.append(gold)
    smooth(t, 1)
    o.rotation_euler = (0, math.radians(12), 0)


def extrude_shape(points, depth, m, bevel=0.06):
    bm = bmesh.new()
    vs = [bm.verts.new((x, 0, z)) for x, z in points]
    f = bm.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
        v.co.y += depth
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('shape')
    bm.to_mesh(me)
    o = bpy.data.objects.new('shape', me)
    bpy.context.collection.objects.link(o)
    o.location.y = -depth / 2
    b = o.modifiers.new('bevel', 'BEVEL')
    b.width = bevel
    b.segments = 6
    b.limit_method = 'ANGLE'
    o.data.materials.append(m)
    return o


def star():
    m = mat('star', (1.0, 0.8, 0.12), 0.18, metal=0.85, coat=0.8)
    pts = []
    for k in range(10):
        a = math.pi / 2 + k * math.pi / 5
        r = 1.35 if k % 2 == 0 else 0.58
        pts.append((r * math.cos(a), r * math.sin(a)))
    extrude_shape(pts, 0.45, m, 0.14)


def gem():
    m = mat('gem', (0.1, 0.5, 1.0), 0.03, metal=0.35, coat=1.0, transmission=0.55, ior=2.0)
    bpy.context.scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.2
    bm = bmesh.new()
    top = [bm.verts.new((0.62 * math.cos(2 * math.pi * k / 8), 0.62 * math.sin(2 * math.pi * k / 8), 0.55)) for k in range(8)]
    girdle = [bm.verts.new((1.15 * math.cos(2 * math.pi * (k + 0.5) / 8), 1.15 * math.sin(2 * math.pi * (k + 0.5) / 8), 0.15)) for k in range(8)]
    tip = bm.verts.new((0, 0, -1.1))
    bm.faces.new(top)
    for k in range(8):
        a, b = top[k], top[(k + 1) % 8]
        g0, g1 = girdle[(k - 1) % 8], girdle[k]
        bm.faces.new((a, b, g1))
        bm.faces.new((a, g1, g0))
        bm.faces.new((g1, girdle[(k + 1) % 8] if False else g1, tip)) if False else None
    for k in range(8):
        bm.faces.new((girdle[k], girdle[(k + 1) % 8], tip)) if False else None
    for k in range(8):
        bm.faces.new((girdle[(k + 1) % 8], girdle[k], tip))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('gem')
    bm.to_mesh(me)
    o = bpy.data.objects.new('gem', me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    o.rotation_euler = (math.radians(-62), 0, math.radians(10))
    bpy.context.scene.cycles.samples = 128


def seven():
    red = mat('seven', (0.85, 0.02, 0.02), 0.12, coat=1.0)
    gold = mat('goldrim', (1.0, 0.78, 0.25), 0.18, metal=1.0)
    # a bold red 7 with a gold edge standing out behind it
    for rim, dy, m in ((False, 0.0, red), (True, 0.18, gold)):
        bpy.ops.object.text_add(location=(0, dy, -0.05), rotation=(math.radians(90), 0, 0))
        t = bpy.context.object
        t.data.body = '7'
        t.data.align_x = 'CENTER'
        t.data.align_y = 'CENTER'
        t.data.size = 2.9
        t.data.offset = 0.2 if rim else 0.1
        t.data.extrude = 0.25 if not rim else 0.12
        t.data.bevel_depth = 0.07 if not rim else 0.03
        t.data.bevel_resolution = 5
        t.data.materials.append(m)


MAKERS = dict(cherry=cherry, lemon=lemon, orange=orange, grapes=grapes, melon=melon, bell=bell, star=star, gem=gem, seven=seven)
for name, fn in MAKERS.items():
    if ONLY and name not in ONLY:
        continue
    reset()
    globals()['GREEN'] = mat('stem', (0.12, 0.35, 0.06), 0.45, coat=0.2)
    fn()
    render(name)
