# city.blend の PLATEAU の建物を、Google の実写3Dタイルに差し替える（優矢）
# 使い方: Blender -b video/city.blend -P video/build_tiles.py
#   先に python3 video/tiles_fetch.py と video/tiles_localize.py を済ませておく。保存後に video/tiles/ は消す
import json, os, shutil, statistics, time, bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(bpy.data.filepath), '..'))
D = os.path.join(ROOT, 'video', 'tiles')
meta = json.load(open(os.path.join(D, 'tiles.json')))

for o in list(bpy.data.objects):
    if o.name.startswith(('lod2_', 'lod0', 'ground', 'tiles_root', 'tile_')):
        bpy.data.objects.remove(o, do_unlink=True)

# 時間帯の色調整は各材質の Tint（RGB）で変える（昼は白、夕方は橙、夜は暗い青）。shot.py がまとめて書き換える

root = bpy.data.objects.new('tiles_root', None)
bpy.context.scene.collection.objects.link(root)
t0 = time.time()
for i, name in enumerate(meta['files']):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(D, name))
    for o in set(bpy.data.objects) - before:
        o.name = 'tile_' + name
        if o.parent is None:
            o.parent = root
    if i % 100 == 0:
        print('imported', i, f'{time.time() - t0:.0f}s', flush=True)

# 材質: 写真のテクスチャ → Tint を掛ける → 発光（影は写真に焼き込まれているので、照明は当てない）
done = set()
for o in bpy.data.objects:
    if not o.name.startswith('tile_') or o.type != 'MESH':
        continue
    for m in o.data.materials:
        if not m or m.name in done:
            continue
        done.add(m.name)
        nt = m.node_tree
        tex = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)
        tname = tex.name if tex else None
        for n in [n for n in nt.nodes if n.name != tname]:
            nt.nodes.remove(n)
        tex = nt.nodes.get(tname) if tname else None  # 消したあとは参照を取り直す
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        tint = nt.nodes.new('ShaderNodeRGB'); tint.name = 'Tint'
        tint.outputs[0].default_value = (1, 1, 1, 1)
        mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1.0
        em = nt.nodes.new('ShaderNodeEmission'); em.name = 'Emit'
        if tex:
            nt.links.new(tex.outputs[0], mix.inputs[6])
        nt.links.new(tint.outputs[0], mix.inputs[7])
        nt.links.new(mix.outputs[2], em.inputs[0])
        nt.links.new(em.outputs[0], out.inputs[0])
        m['kuro_tile'] = 1

# 地面の高さ: 原点付近の頂点の低いほう 3% を地面とみなし、0m に合わせる
zs = []
for o in bpy.data.objects:
    if o.name.startswith('tile_') and o.type == 'MESH':
        mw = o.matrix_world
        vs = o.data.vertices
        for k in range(0, len(vs), 25):
            w = mw @ vs[k].co
            if abs(w.x - 400) < 900 and abs(w.y - 300) < 900:
                zs.append(w.z)
zs.sort()
ground = zs[len(zs) * 3 // 100] if zs else 0
root.location.z = -ground
print('tiles', len(done), 'materials; ground', round(ground, 1), 'm')

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'video', 'city.blend'))
for f in os.listdir(os.path.join(ROOT, 'video')):
    if f.endswith('.blend1'):
        os.remove(os.path.join(ROOT, 'video', f))
shutil.rmtree(D, ignore_errors=True)  # 取り込んだら元のタイルは消す
print('saved city.blend with tiles; removed video/tiles')
