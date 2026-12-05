# 動画用の街（優矢）: PLATEAU の建物・地面・空・路線・駅を組んで video/city.blend に保存する
# 使い方: /Applications/Blender.app/Contents/MacOS/Blender -b -P video/build_city.py
# 座標: network は (x=東, y=高度, z=北)。Blender は (x=東, y=北, z=上) なので (x, z, y) に入れ替える。
import json, os, bpy, bmesh

ROOT = os.path.abspath(os.path.join(os.path.dirname(bpy.data.filepath or __file__), '..'))
if not os.path.exists(os.path.join(ROOT, 'app')):
    ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
PUB = os.path.join(ROOT, 'app', 'public')
DATA = os.path.join(ROOT, 'video', 'data')


def hex_rgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c]


def emission(name, rgb, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*rgb, 1)
    em.inputs['Strength'].default_value = strength
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def principled(name, rgb, rough=0.7, emit=None, emit_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = emit_strength
    return m


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---- 建物（1km 以内は LOD2、外側は LOD0 の屋根形を押し出す） ----
bld = principled('building', (0.055, 0.065, 0.09), 0.85, emit=(0.08, 0.12, 0.22), emit_strength=0.15)
manifest = json.load(open(os.path.join(PUB, 'lod2', 'manifest.json')))
for f in manifest['files']:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(PUB, f['file']))
    print('imported', f['file'], flush=True)
    for o in set(bpy.data.objects) - before:
        if o.type == 'MESH':
            o.data.materials.clear()
            o.data.materials.append(bld)
            o.name = 'lod2_' + f['mesh']

pb = json.load(open(os.path.join(PUB, 'plateau_buildings.json')))
skip = set(pb.get('lod2', []))
verts, faces = [], []
for i, b in enumerate(pb['b']):
    if i in skip:
        continue
    h, xs = b[0], b[1:]
    pts = [(xs[k], xs[k + 1]) for k in range(0, len(xs) - 1, 2)]
    if len(pts) > 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    n = len(pts)
    if n < 3:
        continue
    base = len(verts)
    verts += [(x, z, 0.0) for x, z in pts] + [(x, z, h) for x, z in pts]
    faces.append(tuple(base + n + k for k in range(n)))
    faces += [(base + k, base + (k + 1) % n, base + n + (k + 1) % n, base + n + k) for k in range(n)]
print('lod0 buildings', len(faces), flush=True)
me = bpy.data.meshes.new('lod0')
me.from_pydata(verts, [], faces)
me.validate()
lod0 = bpy.data.objects.new('lod0', me)
lod0.data.materials.append(bld)
scene.collection.objects.link(lod0)

# ---- 地面 ----
bpy.ops.mesh.primitive_plane_add(size=16000, location=(500, 800, -0.2))
ground = bpy.context.object
ground.name = 'ground'
ground.data.materials.append(principled('ground', (0.012, 0.014, 0.02), 0.95))

# ---- 空（夜明け前の青） ----
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
nt = world.node_tree
bg = nt.nodes['Background']
bg.inputs['Color'].default_value = (0.004, 0.007, 0.02, 1)
bg.inputs['Strength'].default_value = 1.0

sun = bpy.data.lights.new('moon', 'SUN')
sun.energy = 0.6
sun.color = (0.6, 0.7, 1.0)
so = bpy.data.objects.new('moon', sun)
so.rotation_euler = (0.9, 0.2, 2.6)
scene.collection.objects.link(so)

# ---- 路線（上り・下りの航路を光る管に） と 駅 ----
net = json.load(open(os.path.join(DATA, 'normal.json')))
lines_col = bpy.data.collections.new('lines')
scene.collection.children.link(lines_col)
for line in net['lines']:
    mat = emission('line_' + line['id'], hex_rgb(line['color']), 3.0)
    for d, pts in line['tracks'].items():
        cu = bpy.data.curves.new(f"{line['id']}_{d}", 'CURVE')
        cu.dimensions = '3D'
        cu.bevel_depth = 1.2
        cu.bevel_resolution = 2
        sp = cu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for p, (x, y, z) in zip(sp.points, pts):
            p.co = (x, z, y, 1)
        cu.materials.append(mat)
        ob = bpy.data.objects.new(f"track_{line['id']}_{d}", cu)
        lines_col.objects.link(ob)

pad = emission('station', (0.9, 0.95, 1.0), 6.0)
for st in net['stations']:
    x, z = st['pos']
    bpy.ops.mesh.primitive_torus_add(major_radius=22, minor_radius=1.2, location=(x, z, st['roof_m'] + 0.5))
    t = bpy.context.object
    t.name = 'station_' + st['id']
    t.data.materials.append(pad)
    # 屋上から航路の層まで、光の柱を細く立てる
    bpy.ops.mesh.primitive_cylinder_add(radius=0.8, depth=150 - st['roof_m'], location=(x, z, (150 + st['roof_m']) / 2))
    c = bpy.context.object
    c.name = 'pillar_' + st['id']
    c.data.materials.append(emission('pillar', (0.6, 0.75, 1.0), 1.5))

# ---- 描画の設定 ----
scene.render.engine = 'BLENDER_EEVEE'
ee = scene.eevee
ee.taa_render_samples = 32
ee.use_bloom = True
ee.bloom_intensity = 0.12
ee.bloom_threshold = 0.9
ee.bloom_radius = 6.5
ee.use_gtao = True
ee.use_soft_shadows = True
scene.view_settings.view_transform = 'Filmic'
scene.view_settings.look = 'High Contrast'
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080
scene.render.fps = 30
scene.unit_settings.scale_length = 1.0
for a in ('clip_end',):
    pass

out = os.path.join(ROOT, 'video', 'city.blend')
bpy.ops.wm.save_as_mainfile(filepath=out)
print('saved', out, 'objects', len(bpy.data.objects))
