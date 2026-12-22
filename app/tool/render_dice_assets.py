# Renders the dice game's realistic pieces with Blender (Cycles):
#   board.jpg  - the square table seen from above: walnut frame, brass corners, green felt,
#                a carved walnut rail along the left edge with a groove for the three discs.
#   disc.png   - one disc (ivory face with turned rings and a gold rim), transparent background.
# Layout fractions (of the board side) must match DiscsGeom in app/lib/discs/table_view.dart.
import bpy, math, sys, os

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else '/tmp/dice_out'
os.makedirs(OUT, exist_ok=True)
S = 10.0  # board width in Blender units
SH = 14.0  # board height (portrait, like a phone)

FRAME = 0.075  # wooden frame width
RAIL = (0.095, 0.075, 0.235, 0.925)  # left, top, right, bottom of the disc rail (x of width, y of height)
DISC = 0.105  # disc diameter


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    return sc


def mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree.nodes, m.node_tree.links, m.node_tree.nodes['Principled BSDF']


def walnut(name='walnut', along_x=True, light=1.0):
    """Walnut planks: fine grain lines running along the plank, soft figure, satin varnish."""
    m, n, l, p = mat(name)
    tc = n.new('ShaderNodeTexCoord')
    mp = n.new('ShaderNodeMapping')
    # stretch the texture along the grain
    mp.inputs['Scale'].default_value = (0.12, 1.0, 1.0) if along_x else (1.0, 0.12, 1.0)
    l.new(tc.outputs['Object'], mp.inputs['Vector'])
    wave = n.new('ShaderNodeTexWave')
    wave.bands_direction = 'Y' if along_x else 'X'
    wave.inputs['Scale'].default_value = 7.0
    wave.inputs['Distortion'].default_value = 2.5
    wave.inputs['Detail'].default_value = 3
    wave.inputs['Detail Scale'].default_value = 1.2
    l.new(mp.outputs['Vector'], wave.inputs['Vector'])
    noise = n.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.0
    noise.inputs['Detail'].default_value = 6
    l.new(mp.outputs['Vector'], noise.inputs['Vector'])
    fine = n.new('ShaderNodeTexNoise')
    fine.inputs['Scale'].default_value = 60.0
    fine.inputs['Detail'].default_value = 2
    l.new(mp.outputs['Vector'], fine.inputs['Vector'])
    mix = n.new('ShaderNodeMix')
    mix.data_type = 'FLOAT'
    mix.inputs['Factor'].default_value = 0.55
    l.new(wave.outputs['Fac'], mix.inputs['A'])
    l.new(noise.outputs['Fac'], mix.inputs['B'])
    mix2 = n.new('ShaderNodeMix')
    mix2.data_type = 'FLOAT'
    mix2.inputs['Factor'].default_value = 0.18
    l.new(mix.outputs['Result'], mix2.inputs['A'])
    l.new(fine.outputs['Fac'], mix2.inputs['B'])
    ramp = n.new('ShaderNodeValToRGB')
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.3, (0.035 * light, 0.016 * light, 0.008 * light, 1)
    e[1].position, e[1].color = 0.75, (0.16 * light, 0.075 * light, 0.035 * light, 1)
    mid = e.new(0.5)
    mid.color = (0.085 * light, 0.038 * light, 0.017 * light, 1)
    l.new(mix2.outputs['Result'], ramp.inputs['Fac'])
    l.new(ramp.outputs['Color'], p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = 0.42
    p.inputs['Coat Weight'].default_value = 0.25
    p.inputs['Coat Roughness'].default_value = 0.2
    bump = n.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.05
    l.new(mix2.outputs['Result'], bump.inputs['Height'])
    l.new(bump.outputs['Normal'], p.inputs['Normal'])
    return m


def felt():
    """Billiard-style wool felt: fine fibres, a faint weave, gentle colour variation and a
    darker, more worn band near the rails."""
    m, n, l, p = mat('felt')
    tc = n.new('ShaderNodeTexCoord')
    # fibres: stretched fine noise in two directions
    fib = []
    for sx, sy in ((1.0, 0.08), (0.08, 1.0)):
        mp = n.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (sx, sy, 1)
        l.new(tc.outputs['Object'], mp.inputs['Vector'])
        nz = n.new('ShaderNodeTexNoise')
        nz.inputs['Scale'].default_value = 420
        nz.inputs['Detail'].default_value = 3
        nz.inputs['Roughness'].default_value = 0.7
        l.new(mp.outputs['Vector'], nz.inputs['Vector'])
        fib.append(nz)
    weave = n.new('ShaderNodeMix')
    weave.data_type = 'FLOAT'
    weave.inputs['Factor'].default_value = 0.5
    l.new(fib[0].outputs['Fac'], weave.inputs['A'])
    l.new(fib[1].outputs['Fac'], weave.inputs['B'])
    fuzz = n.new('ShaderNodeTexNoise')
    fuzz.inputs['Scale'].default_value = 1500
    fuzz.inputs['Detail'].default_value = 2
    fine = n.new('ShaderNodeMix')
    fine.data_type = 'FLOAT'
    fine.inputs['Factor'].default_value = 0.35
    l.new(weave.outputs['Result'], fine.inputs['A'])
    l.new(fuzz.outputs['Fac'], fine.inputs['B'])
    # large, soft colour variation
    big = n.new('ShaderNodeTexNoise')
    big.inputs['Scale'].default_value = 0.35
    big.inputs['Detail'].default_value = 3
    l.new(tc.outputs['Object'], big.inputs['Vector'])
    # darker towards the rails: distance from the centre
    sep = n.new('ShaderNodeSeparateXYZ')
    l.new(tc.outputs['Object'], sep.inputs['Vector'])
    edge = []
    for axis, half in (('X', S / 2), ('Y', SH / 2)):
        ab = n.new('ShaderNodeMath')
        ab.operation = 'ABSOLUTE'
        l.new(sep.outputs[axis], ab.inputs[0])
        dv = n.new('ShaderNodeMath')
        dv.operation = 'DIVIDE'
        dv.inputs[1].default_value = half
        l.new(ab.outputs[0], dv.inputs[0])
        edge.append(dv)
    mx = n.new('ShaderNodeMath')
    mx.operation = 'MAXIMUM'
    l.new(edge[0].outputs[0], mx.inputs[0])
    l.new(edge[1].outputs[0], mx.inputs[1])
    vig = n.new('ShaderNodeMapRange')
    vig.inputs['From Min'].default_value = 0.72
    vig.inputs['From Max'].default_value = 0.93
    vig.inputs['To Min'].default_value = 1.0
    vig.inputs['To Max'].default_value = 0.55
    l.new(mx.outputs[0], vig.inputs['Value'])
    ramp = n.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (0.006, 0.062, 0.025, 1)
    ramp.color_ramp.elements[1].color = (0.018, 0.135, 0.055, 1)
    l.new(big.outputs['Fac'], ramp.inputs['Fac'])
    tex = n.new('ShaderNodeMix')
    tex.data_type = 'RGBA'
    tex.blend_type = 'MULTIPLY'
    tex.inputs['Factor'].default_value = 0.45
    l.new(ramp.outputs['Color'], tex.inputs['A'])
    fc = n.new('ShaderNodeCombineXYZ')
    l.new(fine.outputs['Result'], fc.inputs['X'])
    l.new(fine.outputs['Result'], fc.inputs['Y'])
    l.new(fine.outputs['Result'], fc.inputs['Z'])
    l.new(fc.outputs['Vector'], tex.inputs['B'])
    dark = n.new('ShaderNodeMix')
    dark.data_type = 'RGBA'
    dark.blend_type = 'MULTIPLY'
    dark.inputs['Factor'].default_value = 1.0
    l.new(tex.outputs['Result'], dark.inputs['A'])
    vc = n.new('ShaderNodeCombineXYZ')
    l.new(vig.outputs['Result'], vc.inputs['X'])
    l.new(vig.outputs['Result'], vc.inputs['Y'])
    l.new(vig.outputs['Result'], vc.inputs['Z'])
    l.new(vc.outputs['Vector'], dark.inputs['B'])
    bright = n.new('ShaderNodeMath')
    bright.operation = 'MULTIPLY'
    bright.inputs[1].default_value = 1.9
    gain = n.new('ShaderNodeMix')
    gain.data_type = 'RGBA'
    gain.blend_type = 'MULTIPLY'
    gain.inputs['Factor'].default_value = 1.0
    gain.inputs['B'].default_value = (1.9, 1.9, 1.9, 1)
    l.new(dark.outputs['Result'], gain.inputs['A'])
    l.new(gain.outputs['Result'], p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = 1.0
    p.inputs['Sheen Weight'].default_value = 1.0
    p.inputs['Sheen Roughness'].default_value = 0.45
    p.inputs['Sheen Tint'].default_value = (0.45, 0.85, 0.55, 1)
    bump = n.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.45
    bump.inputs['Distance'].default_value = 0.004
    l.new(fine.outputs['Result'], bump.inputs['Height'])
    l.new(bump.outputs['Normal'], p.inputs['Normal'])
    return m


def brass():
    m, n, l, p = mat('brass')
    p.inputs['Base Color'].default_value = (0.78, 0.55, 0.22, 1)
    p.inputs['Metallic'].default_value = 1.0
    p.inputs['Roughness'].default_value = 0.38
    return m


def ivory():
    m, n, l, p = mat('ivory')
    tc = n.new('ShaderNodeTexCoord')
    grad = n.new('ShaderNodeTexGradient')
    grad.gradient_type = 'SPHERICAL'
    mp = n.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (1.15, 1.15, 1.15)
    l.new(tc.outputs['Object'], mp.inputs['Vector'])
    l.new(mp.outputs['Vector'], grad.inputs['Vector'])
    p.inputs["Base Color"].default_value = (0.93, 0.86, 0.70, 1)
    p.inputs['Roughness'].default_value = 0.25
    p.inputs['Coat Weight'].default_value = 0.5
    p.inputs['Subsurface Weight'].default_value = 0.15
    return m


def box(name, x0, y0, x1, y1, z0, z1, material, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add()
    o = bpy.context.object
    o.name = name
    o.scale = ((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)
    o.location = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width = bevel
        b.segments = 5
    o.data.materials.append(material)
    return o


def to_xy(fx, fy):
    """Board fractions (0..1 from the top-left) to Blender coordinates (centered, y up)."""
    return (fx - 0.5) * S, (0.5 - fy) * SH


def lights(strength=1.0):
    # a warm key from the upper left and a soft fill, both low enough that their mirror
    # reflections fall outside the top-down camera
    bpy.ops.object.light_add(type='AREA', location=(-14, 12, 9))
    key = bpy.context.object
    key.data.energy = 9000 * strength
    key.data.size = 8
    key.data.color = (1.0, 0.92, 0.8)
    d = key.location.normalized()
    key.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    bpy.ops.object.light_add(type='AREA', location=(14, -10, 8))
    fill = bpy.context.object
    fill.data.energy = 3000 * strength
    fill.data.size = 12
    d2 = fill.location.normalized()
    fill.rotation_euler = d2.to_track_quat('Z', 'Y').to_euler()
    w = bpy.data.worlds.new('w')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.05, 0.045, 0.04, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    bpy.context.scene.world = w


def camera(size):
    bpy.ops.object.camera_add(location=(0, 0, 20))
    c = bpy.context.object
    c.data.type = 'ORTHO'
    c.data.ortho_scale = size
    bpy.context.scene.camera = c


def board():
    sc = reset()
    sc.render.resolution_x = 1000
    sc.render.resolution_y = 1400
    sc.render.film_transparent = False
    wood_h, wood_v, wood2, cloth, gold = walnut('walnut_h', True), walnut('walnut_v', False), walnut('walnut_rail', False, 0.85), felt(), brass()
    h = S / 2  # half width
    hy = SH / 2  # half height
    f = FRAME * S
    # felt surface, a little below the frame
    box('felt', -h + f * 0.9, -hy + f * 0.9, h - f * 0.9, hy - f * 0.9, -0.3, 0.0, cloth)
    # the frame: four rails, rounded on top
    box('top', -h, hy - f, h, hy, -0.3, 0.32, wood_h, 0.12)
    box('bottom', -h, -hy, h, -hy + f, -0.3, 0.32, wood_h, 0.12)
    box('left', -h, -hy, -h + f, hy, -0.3, 0.32, wood_v, 0.12)
    box('right', h - f, -hy, h, hy, -0.3, 0.32, wood_v, 0.12)
    # inner lip between frame and felt
    for (a, b, c, d) in [(-h + f, hy - f - 0.06, h - f, hy - f), (-h + f, -hy + f, h - f, -hy + f + 0.06), (-h + f, -hy + f, -h + f + 0.06, hy - f), (h - f - 0.06, -hy + f, h - f, hy - f)]:
        box('lip', a, b, c, d, -0.05, 0.07, gold, 0.02)
    # brass corners
    cs = f * 1.25
    for sx in (-1, 1):
        for sy in (-1, 1):
            x0 = h - cs if sx > 0 else -h
            y0 = hy - cs if sy > 0 else -hy
            box('corner', x0, y0, x0 + cs, y0 + cs, 0.0, 0.36, gold, 0.08)
    # the disc rail along the left: a walnut block with a rounded groove
    lx, ty = to_xy(RAIL[0], RAIL[1])
    rx, by = to_xy(RAIL[2], RAIL[3])
    rail = box('rail', lx, by, rx, ty, -0.05, 0.42, wood2, 0.1)
    gw = (rx - lx) * 0.78
    cx = (lx + rx) / 2
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=gw / 2, depth=(ty - by) - gw * 0.4, location=(cx, (ty + by) / 2, 0.42))
    groove = bpy.context.object
    groove.rotation_euler = (math.radians(90), 0, 0)
    groove.scale = (1, 0.42, 1)
    bpy.ops.object.transform_apply(rotation=True, scale=True)
    m = rail.modifiers.new('groove', 'BOOLEAN')
    m.operation = 'DIFFERENCE'
    m.object = groove
    groove.hide_render = True
    # felt lining in the groove
    gm, gn, gl, gp = mat('groove_felt')
    gp.inputs['Base Color'].default_value = (0.03, 0.012, 0.006, 1)
    gp.inputs['Roughness'].default_value = 1
    box('lining', cx - gw * 0.36, by + gw * 0.25, cx + gw * 0.36, ty - gw * 0.25, 0.02, 0.24, gm)
    # brass marks splitting the rail in three: opponent's end, the middle, my end
    for frac in (1 / 3, 2 / 3):
        y = ty - (ty - by) * frac
        box('mark', lx + 0.06, y - 0.035, rx - 0.06, y + 0.035, 0.0, 0.45, gold, 0.015)
    lights()
    camera(SH)
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 88
    sc.render.filepath = os.path.join(OUT, 'board.jpg')
    bpy.ops.render.render(write_still=True)


def disc():
    sc = reset()
    sc.render.resolution_x = sc.render.resolution_y = 320
    sc.render.film_transparent = True
    gold, bone = brass(), ivory()
    r = 1.0
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=r, depth=0.34, location=(0, 0, 0))
    rim = bpy.context.object
    b = rim.modifiers.new('bevel', 'BEVEL')
    b.width = 0.08
    b.segments = 6
    rim.data.materials.append(gold)
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=r * 0.86, depth=0.36, location=(0, 0, 0.012))
    face = bpy.context.object
    fb = face.modifiers.new('bevel', 'BEVEL')
    fb.width = 0.05
    fb.segments = 5
    face.data.materials.append(bone)
    # turned rings on the face
    for rr, w in ((0.62, 0.025), (0.36, 0.03)):
        bpy.ops.mesh.primitive_torus_add(major_radius=rr, minor_radius=w, location=(0, 0, 0.19))
        t = bpy.context.object
        tm, tn, tl, tp = mat('ring')
        tp.inputs['Base Color'].default_value = (0.62, 0.45, 0.2, 1)
        tp.inputs['Metallic'].default_value = 0.8
        tp.inputs['Roughness'].default_value = 0.3
        t.data.materials.append(tm)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.12, location=(0, 0, 0.13))
    bpy.context.object.data.materials.append(gold)
    lights(0.32)
    camera(2.08)
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.filepath = os.path.join(OUT, 'disc.png')
    bpy.ops.render.render(write_still=True)


what = sys.argv[sys.argv.index('--') + 2] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else 'all'
if what in ('all', 'board'):
    board()
if what in ('all', 'disc'):
    disc()
