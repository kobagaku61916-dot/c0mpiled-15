# 動画のカットを1本ずつ書き出す（優矢）
# 使い方: Blender -b video/city.blend -P video/shot.py -- <shot> [still]
#   still を付けると真ん中の1枚だけ video/out/<shot>.png に書き出す（見た目の確認用）
import json, math, os, sys, bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(bpy.data.filepath), '..'))
DATA = os.path.join(ROOT, 'video', 'data')
OUT = os.path.join(ROOT, 'video', 'out')
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else ['overview', 'still']
SHOT, STILL = args[0], 'still' in args
scene = bpy.context.scene


def bl(p):  # network (x, y=高度, z=北) → Blender (x, y=北, z=上)
    return Vector((p[0], p[2], p[1]))


def hex_rgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c]


def emission(name, rgb, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new('ShaderNodeOutputMaterial')
    e = nt.nodes.new('ShaderNodeEmission')
    e.inputs['Color'].default_value = (*rgb, 1)
    e.inputs['Strength'].default_value = strength
    nt.links.new(e.outputs[0], o.inputs[0])
    return m


def set_fcurve(id_data, path, index, frames, values, interp='LINEAR'):
    ad = id_data.animation_data or id_data.animation_data_create()
    if not ad.action:
        ad.action = bpy.data.actions.new(id_data.name + '_act')
    fc = ad.action.fcurves.find(path, index=index) or ad.action.fcurves.new(path, index=index)
    fc.keyframe_points.add(len(frames))
    co = []
    for f, v in zip(frames, values):
        co += [f, v]
    fc.keyframe_points.foreach_set('co', co)
    for k in fc.keyframe_points:
        k.interpolation = interp
    fc.update()


class Track:  # 1 便の位置（1 秒ごと）を補間して返す
    def __init__(self, trip):
        self.id, self.line, self.color = trip['id'], trip['line'], trip['color']
        self.t = [p[0] for p in trip['pts']]
        self.p = [bl(p[1:]) for p in trip['pts']]

    def at(self, t):
        if t <= self.t[0]:
            return self.p[0].copy()
        if t >= self.t[-1]:
            return self.p[-1].copy()
        i = int(t - self.t[0])
        i = min(i, len(self.t) - 2)
        a = (t - self.t[i]) / (self.t[i + 1] - self.t[i])
        return self.p[i].lerp(self.p[i + 1], a)


# ---- 機体（小さなクアッドコプター。中心が路線の色で光る） ----
def make_drone_mesh(name, rgb):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((1.2, 1.2, 0.35, 1)))
    for ang in (45, 135, 225, 315):
        r = math.radians(ang)
        c = Vector((math.cos(r) * 1.3, math.sin(r) * 1.3, 0.1))
        bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.6, radius2=0.6, depth=0.05,
                              matrix=Matrix.Translation(c))
        arm = Matrix.Translation(c * 0.5) @ Matrix.Rotation(r, 4, 'Z') @ Matrix.Diagonal((1.3, 0.12, 0.08, 1))
        bmesh.ops.create_cube(bm, size=1.0, matrix=arm)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(emission(name + '_glow', rgb, 6 if K > 1 else 25))
    return me


def _mat(name, base=None, emit=None, strength=0.0, alpha=None):
    """胴体・枠・光る帯・ローター円盤・灯火の材質"""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if p is None:
        p = nt.nodes.new('ShaderNodeBsdfPrincipled')
        out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None) or nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(p.outputs[0], out.inputs[0])
    if base:
        p.inputs['Base Color'].default_value = (*base, 1)
        p.inputs['Roughness'].default_value = 0.45
    if emit:
        p.inputs['Emission Color'].default_value = (*emit, 1)
        p.inputs['Emission Strength'].default_value = strength
    if alpha is not None:
        p.inputs['Alpha'].default_value = alpha
        m.blend_method = 'BLEND'
    return m


def make_drone_real(name, rgb):
    """ビューア（app/drone.js）と同じ形のマルチコプター。対角 1m。+x が前、+y が左"""
    import bmesh
    bm = bmesh.new()
    mats = [_mat('dr_shell', (0.16, 0.17, 0.19)),
            _mat('dr_dark', (0.03, 0.035, 0.045)),
            _mat(name + '_accent', rgb, rgb, 5.0),
            _mat('dr_disc', (0.02, 0.022, 0.026), alpha=0.32),
            _mat('dr_red', (1, 0.1, 0.1), (1, 0.08, 0.08), 30.0),
            _mat('dr_green', (0.1, 1, 0.3), (0.1, 1, 0.3), 30.0),
            _mat('dr_white', (1, 1, 1), (1, 1, 1), 10.0)]

    def put(res, mi):
        vs = res['verts']
        for f in {f for v in vs for f in v.link_faces}:
            f.material_index = mi

    def box(sx, sy, sz, at, mi, rot=None):
        mtx = Matrix.Translation(at) @ (rot or Matrix.Identity(4)) @ Matrix.Diagonal((sx, sy, sz, 1))
        put(bmesh.ops.create_cube(bm, size=1.0, matrix=mtx), mi)

    def cyl(r1, r2, h, at, mi, seg=12, rot=None):
        mtx = Matrix.Translation(at) @ (rot or Matrix.Identity(4))
        put(bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h, matrix=mtx), mi)

    def ball(r, at, mi):
        put(bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=r, matrix=Matrix.Translation(at)), mi)

    box(0.34, 0.26, 0.12, Vector((0, 0, 0)), 0)                     # 胴体
    cyl(0.12, 0.09, 0.06, Vector((0, 0, 0.09)), 1, 16)               # 上の蓋
    box(0.36, 0.28, 0.035, Vector((0, 0, -0.02)), 2)                 # 路線色の帯
    ball(0.045, Vector((0.17, 0, -0.08)), 1)                         # カメラ
    r = 0.5
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        c = Vector((math.cos(a) * r, math.sin(a) * r, 0))
        rot = Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'Y')
        cyl(0.018, 0.018, r, c * 0.5, 1, 8, rot)                     # アーム
        cyl(0.035, 0.035, 0.06, c + Vector((0, 0, 0.03)), 1)         # モーター
        cyl(0.19, 0.19, 0.004, c + Vector((0, 0, 0.075)), 3, 28)     # 回っているローター
    for s in (-1, 1):                                                # 脚とスキッド
        for f in (-1, 1):
            box(0.024, 0.024, 0.16, Vector((f * 0.1, s * 0.11, -0.13)), 1)
        box(0.42, 0.028, 0.028, Vector((0, s * 0.14, -0.21)), 1)
    ball(0.03, Vector((math.cos(3 * math.pi / 4) * r, math.sin(3 * math.pi / 4) * r, 0)), 4)    # 左 赤
    ball(0.03, Vector((math.cos(-3 * math.pi / 4) * r, math.sin(-3 * math.pi / 4) * r, 0)), 5)  # 右 緑
    ball(0.03, Vector((0, 0, 0.13)), 6)                                                         # 上の白
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    return me


DRONE_GLB = os.path.join(ROOT, 'app', 'public', 'models', 'drone.glb')  # ビューアと同じ機体（あれば使う）


def load_glb_drone():
    """drone.glb を1つのメッシュにまとめ、対角 1m・中心が原点になるよう縮める。無ければ None"""
    if not os.path.exists(DRONE_GLB):
        return None
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=DRONE_GLB)
    new = [o for o in set(bpy.data.objects) - before]
    meshes = [o for o in new if o.type == 'MESH']
    if not meshes:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    me = ob.data
    xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]; zs = [v.co.z for v in me.vertices]
    c = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2))
    k = 1.0 / max(max(xs) - min(xs), max(ys) - min(ys), 1e-6)
    me.transform(Matrix.Diagonal((k, k, k, 1)) @ Matrix.Translation(-c))
    for o in new:
        if o != ob:
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.data.objects.remove(ob, do_unlink=True)  # メッシュだけ残して、便ごとに使い回す
    return me


PAYLOAD_MATS = []


def add_payload(bm, bottom_z, mi):
    """機体の下に吊った荷物（段ボール箱と、留めるベルト・吊り具）。対角 1m の機体に合わせた大きさ"""
    import bmesh
    if not PAYLOAD_MATS:
        PAYLOAD_MATS.extend([_mat('payload_box', (0.42, 0.27, 0.14)), _mat('payload_strap', (0.05, 0.05, 0.06))])
    top = bottom_z - 0.05  # 吊り具のぶん少し下げる
    parts = [  # (中心, 大きさ, 材質)
        ((0, 0, top - 0.11), (0.30, 0.24, 0.22), mi),            # 箱
        ((0, 0, top - 0.11), (0.31, 0.05, 0.225), mi + 1),       # ベルト
        ((0, 0, top - 0.11), (0.05, 0.25, 0.225), mi + 1),
        ((0.09, 0, bottom_z - 0.025), (0.02, 0.02, 0.06), mi + 1),  # 吊り具
        ((-0.09, 0, bottom_z - 0.025), (0.02, 0.02, 0.06), mi + 1),
    ]
    for c, size, m in parts:
        r = bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(c) @ Matrix.Diagonal((*size, 1)))
        for f in {f for v in r['verts'] for f in v.link_faces}:
            f.material_index = m


def make_drone_glb(base, name, rgb):
    """GLB の機体に、路線色に光る輪と航法灯を足したメッシュ"""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(base)
    n0 = len(base.materials)
    acc = _mat(name + '_accent', rgb, rgb, 6.0)
    red, green = _mat('dr_red', (1, 0.1, 0.1), (1, 0.08, 0.08), 30.0), _mat('dr_green', (0.1, 1, 0.3), (0.1, 1, 0.3), 30.0)
    res = bmesh.ops.create_circle(bm, cap_ends=False, segments=32, radius=0.36)
    ring = bmesh.ops.extrude_edge_only(bm, edges=[e for e in bm.edges if all(v in res['verts'] for v in e.verts)])
    for v in [g for g in ring['geom'] if isinstance(g, bmesh.types.BMVert)]:
        v.co *= 0.92
        v.co.z -= 0.012
    for f in {f for v in res['verts'] for f in v.link_faces}:
        f.material_index = n0
    for mi, y in ((n0 + 1, 0.42), (n0 + 2, -0.42)):
        r = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=0.03, matrix=Matrix.Translation((-0.3, y, 0)))
        for f in {f for v in r['verts'] for f in v.link_faces}:
            f.material_index = mi
    add_payload(bm, min(v.co.z for v in base.vertices), n0 + 3)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in list(base.materials) + [acc, red, green] + PAYLOAD_MATS:
        me.materials.append(m)
    return me


SHOTS = {
    # データ, 秒あたりのフレーム数, 書き出す時間帯（シミュレーションの秒）, 機体の大きさ
    'chase':    dict(data='normal', k=5, t=(45, 125), size=1.3),
    'flythrough': dict(data='normal', k=3, t=(0, 60), size=2.5),  # 冒頭: 機体を追ってビルの間を抜ける（データと時刻は focus.json）
    'station':  dict(data='normal', k=10, t=(140, 205), size=2.5),
    'overview': dict(data='normal', k=1, t=(0, 330), size=14.0),
    'rushfail': dict(data='rush_fail', k=1, t=(150, 420), size=14.0),
    'nearmiss': dict(data='rush_fail', k=10, t=(508, 534), size=2.5),
    'fixed':    dict(data='rush_fixed', k=5, t=(1012, 1078), size=2.5),
    'finale':   dict(data='rush_fixed', k=1, t=(300, 600), size=14.0),
}
cfg = SHOTS[SHOT]
# 車道上空の経路（OD モード）など、場所と時刻をデータから決めるときは focus.json を使う（video/focus.py が作る）
FOCUS_PATH = os.path.join(DATA, 'focus.json')
FOCUS = json.load(open(FOCUS_PATH)) if os.path.exists(FOCUS_PATH) else None
if FOCUS:
    _nm_t = FOCUS['nearmiss']['t']
    _fx = FOCUS['fixed']['t'] or [_nm_t, _nm_t]
    _fc = sum(_fx) / 2
    cfg = dict(cfg, t={
        'chase': tuple(FOCUS['chase']['window']),
        'flythrough': tuple(FOCUS['fly']['window']) if FOCUS.get('fly') else cfg['t'],
        'station': (FOCUS['chase']['window'][0], FOCUS['chase']['window'][0] + 65),
        'overview': (FOCUS['normal_span'][0], FOCUS['normal_span'][0] + 330),
        'rushfail': tuple(FOCUS['rush_window']),
        'nearmiss': (_nm_t - 13, _nm_t + 13),
        'fixed': (_fc - 33, _fc + 33),
        'finale': tuple(FOCUS['fixed_window']),
    }[SHOT])
    if SHOT == 'flythrough' and FOCUS.get('fly'):
        cfg['data'] = FOCUS['fly']['data']
DRONE_REAL_SCALE = 2.8  # 対角 1m の実物の形を、前の機体と同じ画面上の大きさにする
K = cfg['k']
# 時間帯: 平常時は昼、ラッシュは夕方、直したあとは夜
TOD = {'flythrough': 'day', 'chase': 'day', 'station': 'day', 'overview': 'day', 'rushfail': 'evening', 'nearmiss': 'evening',
       'fixed': 'night', 'finale': 'night'}[SHOT]


def add_window_lights(m):
    """夜: 建物ごとに灯り具合を変え、階ごとの窓の帯を灯す。地面の道路は薄い橙（街路灯）"""
    nt = m.node_tree
    N = nt.nodes.new
    L = nt.links.new
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    base = out.inputs[0].links[0].from_node
    tex = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)

    def math(op, a, b=None, v=None):
        n = N('ShaderNodeMath'); n.operation = op
        for i, x in enumerate((a, b)):
            if x is None:
                continue
            if isinstance(x, (int, float)):
                n.inputs[i].default_value = x
            else:
                L(x, n.inputs[i])
        return n.outputs[0]

    geo = N('ShaderNodeNewGeometry')
    pos = N('ShaderNodeSeparateXYZ'); L(geo.outputs['Position'], pos.inputs[0])
    nrm = N('ShaderNodeSeparateXYZ'); L(geo.outputs['Normal'], nrm.inputs[0])
    x, y, z, nz = pos.outputs[0], pos.outputs[1], pos.outputs[2], math('ABSOLUTE', nrm.outputs[2])
    wall = math('LESS_THAN', nz, 0.3)
    flat = math('GREATER_THAN', nz, 0.9)

    # 建物ごとの乱数（約30m のセル）→ その建物の灯りの割合
    sc = N('ShaderNodeVectorMath'); sc.operation = 'MULTIPLY'; sc.inputs[1].default_value = (1 / 30, 1 / 30, 0)
    L(geo.outputs['Position'], sc.inputs[0])
    vb = N('ShaderNodeTexVoronoi'); vb.feature = 'F1'; L(sc.outputs[0], vb.inputs['Vector'])
    bc = N('ShaderNodeSeparateColor'); L(vb.outputs['Color'], bc.inputs[0])
    frac_lit = math('MULTIPLY', math('POWER', bc.outputs[0], 3.0), 0.7)  # 多くは少なめ、一部はよく灯る

    # 窓ごとの乱数（横 2.6m × 階 3.6m）
    sw = N('ShaderNodeVectorMath'); sw.operation = 'MULTIPLY'; sw.inputs[1].default_value = (1 / 2.6, 1 / 2.6, 1 / 3.6)
    L(geo.outputs['Position'], sw.inputs[0])
    vw = N('ShaderNodeTexVoronoi'); vw.feature = 'F1'; vw.inputs['Randomness'].default_value = 0.0
    L(sw.outputs[0], vw.inputs['Vector'])
    wc = N('ShaderNodeSeparateColor'); L(vw.outputs['Color'], wc.inputs[0])
    on = math('LESS_THAN', wc.outputs[0], frac_lit)
    # 階の帯: 床と天井のあいだだけ光る（1階分 3.6m のうち 60%）
    band = math('LESS_THAN', math('FRACT', math('DIVIDE', z, 3.6)), 0.6)
    tall = math('GREATER_THAN', z, 14.0)
    win = math('MULTIPLY', math('MULTIPLY', on, band), math('MULTIPLY', wall, tall))

    # 道路: 低くて平らで、緑でない所
    low = math('LESS_THAN', z, 3.0)
    road = math('MULTIPLY', flat, low)
    if tex:
        tc = N('ShaderNodeSeparateColor'); L(tex.outputs[0], tc.inputs[0])
        green = math('SUBTRACT', tc.outputs[1], math('MULTIPLY', math('ADD', tc.outputs[0], tc.outputs[2]), 0.5))
        notgreen = math('LESS_THAN', green, 0.015)
        road = math('MULTIPLY', road, notgreen)

    wramp = N('ShaderNodeValToRGB')
    wramp.color_ramp.elements[0].color = (1.0, 0.66, 0.32, 1)
    wramp.color_ramp.elements[1].color = (1.0, 0.88, 0.7, 1)
    L(wc.outputs[1], wramp.inputs[0])
    we = N('ShaderNodeEmission'); we.inputs['Strength'].default_value = 1.1; L(wramp.outputs[0], we.inputs[0])
    re_ = N('ShaderNodeEmission'); re_.inputs['Color'].default_value = (1.0, 0.5, 0.16, 1); re_.inputs['Strength'].default_value = 0.0

    m1 = N('ShaderNodeMixShader'); L(road, m1.inputs[0]); L(base.outputs[0], m1.inputs[1])
    add = N('ShaderNodeAddShader'); L(base.outputs[0], add.inputs[0]); L(re_.outputs[0], add.inputs[1])
    L(add.outputs[0], m1.inputs[2])
    m2 = N('ShaderNodeMixShader'); L(win, m2.inputs[0]); L(m1.outputs[0], m2.inputs[1]); L(we.outputs[0], m2.inputs[2])
    L(m2.outputs[0], out.inputs[0])


def set_time_of_day(tod):
    """昼・夕方・夜。実写タイルは写真に光が焼き込まれているので、色を掛けて時間帯を表す"""
    world = scene.world
    nt = world.node_tree
    bg = nt.nodes['Background']
    for n in [n for n in nt.nodes if n.type == 'TEX_SKY']:
        nt.nodes.remove(n)
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    tint, emit = {'day': ((1, 1, 1), 1.0), 'evening': ((1.0, 0.6, 0.42), 0.75), 'night': ((0.05, 0.07, 0.15), 0.8)}[tod]
    for m in bpy.data.materials:
        if m.get('kuro_tile'):
            m.node_tree.nodes['Tint'].outputs[0].default_value = (*tint, 1)
            m.node_tree.nodes['Emit'].inputs['Strength'].default_value = emit
    if tod == 'night':
        bg.inputs['Color'].default_value = (0.004, 0.007, 0.02, 1)
        bg.inputs['Strength'].default_value = 1.0
        for m in bpy.data.materials:
            if m.get('kuro_tile'):
                add_window_lights(m)
        return
    # 空: 地平線は明るく、天頂は濃く（昼は青、夕方は橙から紫へ）
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    nt.links.new(sep.outputs[2], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    el = ramp.color_ramp.elements
    if tod == 'day':
        el[0].position, el[0].color = 0.0, (0.62, 0.74, 0.9, 1)
        el[1].position, el[1].color = 0.45, (0.12, 0.3, 0.68, 1)
    else:
        el[0].position, el[0].color = 0.0, (1.0, 0.45, 0.16, 1)
        mid = el.new(0.12); mid.color = (0.55, 0.22, 0.3, 1)
        el[2].position, el[2].color = 0.5, (0.1, 0.08, 0.25, 1)
    bg.inputs['Strength'].default_value = 1.0
    # 昼は光る線が負けるので強くする
    k = 4.0 if tod == 'day' else 2.0
    for m in bpy.data.materials:
        em = next((n for n in m.node_tree.nodes if n.type == 'EMISSION'), None) if m.node_tree else None
        if m.name.startswith(('line_', 'red', 'nofly', 'label', 'drone_')) and em:
            em.inputs['Strength'].default_value *= k

data = json.load(open(os.path.join(DATA, cfg['data'] + '.samples.json')))
tracks = [Track(t) for t in data['trips']]
byid = {t.id: t for t in tracks}
NET = json.load(open(os.path.join(DATA, cfg['data'] + '.json')))
OD = any('path' in t for t in NET['trips'])
if OD:
    # 4路線の線・駅・柱（city.blend に入っている）を消し、便が実際に飛ぶ車道上空の経路を線にする
    for o in [o for o in bpy.data.objects if o.name.startswith(('track_', 'station', 'pillar'))]:
        bpy.data.objects.remove(o, do_unlink=True)
    colors = {l['id']: l['color'] for l in NET['lines']}
    mats = {}
    seen = set()
    for trip in NET['trips']:
        path = [p for p in trip['path']]
        key = tuple((round(p[0]), round(p[1]), round(p[2])) for p in path[::4])
        if key in seen:
            continue
        seen.add(key)
        lid = trip['line']
        if lid not in mats:
            mats[lid] = emission('line_' + lid, hex_rgb(colors.get(lid, '#ffffff')), 2.0)
        cu = bpy.data.curves.new('track_' + trip['id'], 'CURVE')
        cu.dimensions = '3D'
        sp = cu.splines.new('POLY')
        sp.points.add(len(path) - 1)
        for i, p in enumerate(path):
            sp.points[i].co = (*bl(p[:3]), 1)
        cu.materials.append(mats[lid])
        ob = bpy.data.objects.new('track_' + trip['id'], cu)
        scene.collection.objects.link(ob)

# 路線の太さ: 寄りのカットは細く、引きのカットは太く
for o in bpy.data.objects:
    if o.name.startswith('track_'):
        o.data.bevel_depth = (0.06 if SHOT == 'chase' else 0.3) if K > 1 else (2.0 if OD else 4.0)  # 追いかけは機体が線に埋もれないよう細く
for m in bpy.data.materials:
    em = next((n for n in m.node_tree.nodes if n.type == 'EMISSION'), None) if m.name.startswith('line_') and m.node_tree else None
    if em:
        em.inputs['Strength'].default_value = 2.0 if K > 1 else 3.0

GLB_BASE = load_glb_drone() if K > 1 else None
meshes = {}
for tr in tracks:
    if tr.line not in meshes:
        # 寄りのカットは実物の形、引きのカットは点として見える光る機体
        if K == 1:
            meshes[tr.line] = make_drone_mesh('drone_' + tr.line, hex_rgb(tr.color))
        elif GLB_BASE is not None:
            meshes[tr.line] = make_drone_glb(GLB_BASE, 'drone_' + tr.line, hex_rgb(tr.color))
        else:
            meshes[tr.line] = make_drone_real('drone_' + tr.line, hex_rgb(tr.color))
    ob = bpy.data.objects.new('drone_' + tr.id, meshes[tr.line])
    scene.collection.objects.link(ob)
    ob.scale = (cfg['size'] * (DRONE_REAL_SCALE if K > 1 else 1),) * 3
    frames = [t * K for t in tr.t]
    for axis in range(3):
        set_fcurve(ob, 'location', axis, frames, [p[axis] for p in tr.p])
    # 向き: 進む方向へ回す
    yaws, last = [], 0.0
    for i in range(len(tr.p)):
        d = tr.p[min(i + 1, len(tr.p) - 1)] - tr.p[max(i - 1, 0)]
        if d.xy.length > 1:
            last = math.atan2(d.y, d.x)
        yaws.append(last)
    set_fcurve(ob, 'rotation_euler', 2, frames, yaws)
    set_fcurve(ob, 'hide_render', 0, [frames[0] - 1, frames[0], frames[-1], frames[-1] + 1], [1, 0, 0, 1], 'CONSTANT')

LABELS = []
# ---- ニアミス（赤い輪 = 水平 50m の範囲、2機を結ぶ赤い線、距離の文字） ----
if cfg['data'] == 'rush_fail':
    phys = json.load(open(os.path.join(DATA, 'rush_fail_physics.json')))
    red = emission('red', (1.0, 0.03, 0.02), 12)
    for n, v in enumerate(phys['violations']):
        if v['type'] != 'near_miss':
            continue
        if K > 1 and FOCUS and v['trips'] != FOCUS['nearmiss']['trips']:  # 寄りのカットは映す2便だけ
            continue
        a, b = byid[v['trips'][0]], byid[v['trips'][1]]
        pos = bl([v['pos']['x'], v['pos']['y'], v['pos']['z']])
        bpy.ops.mesh.primitive_torus_add(major_radius=50, minor_radius=1.5 if K > 1 else 6, location=pos)
        ring = bpy.context.object
        ring.data.materials.append(red)
        t0 = v['t']
        set_fcurve(ring, 'hide_render', 0, [0, (t0 - 12) * K, (t0 + 14) * K], [1, 0, 1], 'CONSTANT')
        set_fcurve(ring, 'scale', 0, [(t0 - 12) * K, t0 * K, (t0 + 14) * K], [0.2, 1.0, 1.15])
        set_fcurve(ring, 'scale', 1, [(t0 - 12) * K, t0 * K, (t0 + 14) * K], [0.2, 1.0, 1.15])
        # 2機を結ぶ線
        cu = bpy.data.curves.new(f'link{n}', 'CURVE')
        cu.dimensions = '3D'
        cu.bevel_depth = 0.4 if K > 1 else 3
        sp = cu.splines.new('POLY')
        sp.points.add(1)
        cu.materials.append(red)
        lo = bpy.data.objects.new(f'link{n}', cu)
        scene.collection.objects.link(lo)
        fr = list(range(int((t0 - 12) * K), int((t0 + 14) * K) + 1, max(1, K // 5)))
        for i, tr in enumerate((a, b)):
            ps = [tr.at(f / K) for f in fr]
            for axis in range(3):
                set_fcurve(cu, f'splines[0].points[{i}].co', axis, fr, [p[axis] for p in ps])
            set_fcurve(cu, f'splines[0].points[{i}].co', 3, [fr[0]], [1.0])
        set_fcurve(lo, 'hide_render', 0, [0, (t0 - 12) * K, (t0 + 14) * K], [1, 0, 1], 'CONSTANT')
        # 文字
        tc = bpy.data.curves.new(f'label{n}', 'FONT')
        tc.body = f"NEAR MISS  {v['distance_m']:.1f} m"
        tc.align_x = 'CENTER'
        tc.size = 6 if K > 1 else 60
        to = bpy.data.objects.new(f'label{n}', tc)
        to.location = pos + Vector((0, 0, 14 if K > 1 else 90))
        tc.materials.append(emission('label', (1, 0.15, 0.1), 8))
        scene.collection.objects.link(to)
        to.constraints.new('TRACK_TO').target = None
        LABELS.append(to)
        set_fcurve(to, 'hide_render', 0, [0, (t0 - 2) * K, (t0 + 4) * K], [1, 0, 1], 'CONSTANT')

# ---- カメラ ----
cam_data = bpy.data.cameras.new('cam')
cam_data.clip_start = 1
cam_data.clip_end = 20000
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
target = bpy.data.objects.new('target', None)
scene.collection.objects.link(target)
con = cam.constraints.new('TRACK_TO')
con.target = target
con.track_axis = 'TRACK_NEGATIVE_Z'
con.up_axis = 'UP_Y'


# ---- 飛行禁止区域（SPEC の no_fly）: 引きのカットに赤い輪を重ねた壁と文字 ----
if K == 1 and OD and NET.get('no_fly'):
    nf = emission('nofly', (1.0, 0.05, 0.08), 0.6)
    hubv = FOCUS['hub'] if FOCUS else [0, 0]
    zones = [z for z in NET['no_fly'] if z.get('polygon')]
    zones = [z for z in zones if min(math.dist(p, hubv) for p in z['polygon']) < 3500]
    biggest = max(zones, key=lambda z: len(z['polygon']), default=None)
    for zi, z in enumerate(zones):
        poly = z['polygon']
        for h in (0, 80):
            cu = bpy.data.curves.new(f'nofly{zi}_{h}', 'CURVE')
            cu.dimensions = '3D'
            cu.bevel_depth = 1.6
            sp = cu.splines.new('POLY')
            sp.points.add(len(poly) - 1)
            for i, (x, zz) in enumerate(poly):
                sp.points[i].co = (x, zz, h, 1)
            sp.use_cyclic_u = True
            cu.materials.append(nf)
            scene.collection.objects.link(bpy.data.objects.new(f'nofly{zi}_{h}', cu))
    if biggest:
        cx = sum(p[0] for p in biggest['polygon']) / len(biggest['polygon'])
        cz = sum(p[1] for p in biggest['polygon']) / len(biggest['polygon'])
        tc = bpy.data.curves.new('nofly_label', 'FONT')
        tc.body = 'NO-FLY ZONE'
        tc.align_x = 'CENTER'
        tc.size = 90
        to = bpy.data.objects.new('nofly_label', tc)
        to.location = (cx, cz, 230)
        tc.materials.append(emission('nofly_txt', (1.0, 0.2, 0.2), 4))
        scene.collection.objects.link(to)
        to.constraints.new('TRACK_TO')
        LABELS.append(to)
elif K == 1:
    nf = emission('nofly', (1.0, 0.05, 0.08), 1.2)
    for cx, cz, r, label in [(-300, 2200, 600, 'NO-FLY ZONE')]:
        for h in range(0, 181, 30):
            bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=2.5, major_segments=96, location=(cx, cz, h))
            bpy.context.object.data.materials.append(nf)
        tc = bpy.data.curves.new('nofly_label', 'FONT')
        tc.body = label
        tc.align_x = 'CENTER'
        tc.size = 90
        to = bpy.data.objects.new('nofly_label', tc)
        to.location = (cx, cz, 260)
        tc.materials.append(emission('nofly_txt', (1.0, 0.2, 0.2), 4))
        scene.collection.objects.link(to)
        to.constraints.new('TRACK_TO')
        LABELS.append(to)

set_time_of_day(TOD)
for to in LABELS:
    c = to.constraints[0]
    c.target = cam
    c.track_axis = 'TRACK_Z'
    c.up_axis = 'UP_Y'

f0, f1 = int(cfg['t'][0] * K), int(cfg['t'][1] * K)
frames = list(range(f0, f1 + 1, max(1, (f1 - f0) // 400)))
u = lambda f: (f - f0) / max(1, f1 - f0)
ease = lambda x: x * x * (3 - 2 * x)


def key_cam(fn):
    cp, tp = [], []
    for f in frames:
        c, t = fn(f / K, u(f))
        cp.append(c); tp.append(t)
    for axis in range(3):
        set_fcurve(cam, 'location', axis, frames, [p[axis] for p in cp], 'BEZIER')
        set_fcurve(target, 'location', axis, frames, [p[axis] for p in tp], 'BEZIER')


if SHOT == 'chase':
    tr = byid[FOCUS['chase']['trip']] if FOCUS else byid['G-001']
    cam_data.lens = 24

    def fn(t, x):
        p = tr.at(t)
        ahead = tr.at(t + 6)
        d = (ahead - p)
        d = Vector((d.x, d.y, 0)).normalized() if d.xy.length > 1 else Vector((0.2, 1, 0)).normalized()
        side = Vector((-d.y, d.x, 0))
        sw = math.sin(x * math.pi * 1.5)
        if OD:  # 車道の上を飛ぶので、建物にめり込まないよう少し上・後ろから
            return p - d * (32 - 8 * x) + Vector((0, 0, 14 + 4 * sw)) + side * (10 * sw), p + d * 20 - Vector((0, 0, 2))
        return p - d * (15 - 4 * x) + Vector((0, 0, 3 + 3 * sw)) + side * (7 * sw), p + d * 12 + Vector((0, 0, 0.5))
    key_cam(fn)
elif SHOT == 'flythrough':
    # 戦闘機のように: 機体の少し後ろを同じ経路でなぞり、曲がるときは曲がる向きへ滑らかに傾く
    from mathutils import Quaternion
    tr = byid[FOCUS['fly']['trip']]
    cam.constraints.clear()
    cam.rotation_mode = 'QUATERNION'
    cam_data.lens = 18
    scene.render.use_motion_blur = True
    LAG, LEAD = 1.6, 2.5  # 秒（巡航 15m/s で約 24m 後ろ、約 38m 先を見る）

    def yaw(t):
        d = tr.at(t + 1.0) - tr.at(t - 1.0)
        return math.atan2(d.y, d.x) if d.xy.length > 0.5 else None
    ts = [f / K for f in range(f0 - 3 * K, f1 + 3 * K + 1)]
    ys, last = [], 0.0
    for t in ts:
        y = yaw(t)
        if y is None:
            y = last
        while y - last > math.pi:
            y -= 2 * math.pi
        while y - last < -math.pi:
            y += 2 * math.pi
        ys.append(y)
        last = y
    rate = [(ys[min(i + K, len(ys) - 1)] - ys[max(i - K, 0)]) / 2 for i in range(len(ys))]  # 1 秒あたりの向きの変化
    def smooth(vals, sec):  # 前後 sec 秒の重み付き平均（三角窓）で、角の折れをならす
        w = max(1, int(sec * K))
        out = []
        for i in range(len(vals)):
            acc, tot = None, 0.0
            for j in range(max(0, i - w), min(len(vals), i + w + 1)):
                k = 1.0 - abs(j - i) / (w + 1)
                acc = vals[j] * k if acc is None else acc + vals[j] * k
                tot += k
            out.append(acc / tot)
        return out
    roll = smooth([max(-0.45, min(0.45, 1.4 * r)) for r in smooth(rate, 1.5)], 1.5)  # 傾きはゆっくり入ってゆっくり戻る
    cam_raw = [tr.at(t - LAG) + Vector((0, 0, 4.5)) for t in ts]
    aim_raw = [tr.at(t + LEAD) + Vector((0, 0, 1.0)) for t in ts]
    cam_s, aim_s = smooth(cam_raw, 1.2), smooth(aim_raw, 1.6)  # カメラの通り道と視線をならす
    fr = list(range(f0, f1 + 1))
    cps, qs, prev = [], [], None
    for f in fr:
        i = f - (f0 - 3 * K)
        c = cam_s[i]
        look = aim_s[i] - c
        q = look.to_track_quat('-Z', 'Y') @ Quaternion((0, 0, 1), roll[i])
        if prev is not None and prev.dot(q) < 0:
            q.negate()
        prev = q
        cps.append(c); qs.append(q)
    for axis in range(3):
        set_fcurve(cam, 'location', axis, fr, [p[axis] for p in cps], 'BEZIER')
    for k in range(4):
        set_fcurve(cam, 'rotation_quaternion', k, fr, [q[k] for q in qs], 'BEZIER')
elif SHOT == 'station':  # 表参道の屋上。地下鉄の駅のように垂直に降りて止まり、また上がる
    cam_data.lens = 24
    if FOCUS:  # 便が集まる場所（渋谷）のまわりを、低めにゆっくり回る
        cam_data.lens = 28
        hv = Vector((FOCUS['hub'][0], FOCUS['hub'][1], 90))
        key_cam(lambda t, x: (hv + Vector((math.cos(math.radians(-100 + 50 * x)) * 650, math.sin(math.radians(-100 + 50 * x)) * 650, 300 - 40 * x)), hv))
    else:
        st = Vector((1000, 700, 40))
        key_cam(lambda t, x: (st + Vector((90 - 40 * x, -110 + 30 * x, 95 - 20 * x)), st + Vector((0, 0, 30))))
elif SHOT in ('overview', 'finale'):
    cam_data.lens = 30
    c = Vector((FOCUS['hub'][0], FOCUS['hub'][1], 60)) if FOCUS else Vector((500, 600, 60))

    def fn(t, x):
        a = math.radians(-120 + 70 * x)
        r = 3200 - 600 * ease(x) if SHOT == 'overview' else 2600 + 900 * ease(x)
        h = 1500 - 300 * ease(x) if SHOT == 'overview' else 1100 + 900 * ease(x)
        return c + Vector((math.cos(a) * r, math.sin(a) * r, h)), c
    key_cam(fn)
elif SHOT == 'rushfail':
    cam_data.lens = 30
    c = Vector((FOCUS['hub'][0], FOCUS['hub'][1], 60)) if FOCUS else Vector((500, 900, 60))
    key_cam(lambda t, x: (c + Vector((math.cos(math.radians(-60 + 40 * x)) * 2400, math.sin(math.radians(-60 + 40 * x)) * 2400, 1300)), c))
elif SHOT in ('nearmiss', 'fixed'):  # G-011 と G-012 が渋谷〜表参道で詰まる場所
    cam_data.lens = 35
    pos = bl(FOCUS['nearmiss']['pos']) if FOCUS else bl([800.7, 100, 547.1])  # 修復前にニアミスした2便の場所
    key_cam(lambda t, x: (pos + Vector((70 - 30 * x, -150 + 20 * x, 90)), pos + Vector((0, 0, 0))))

scene.frame_start, scene.frame_end = f0, f1
scene.render.use_motion_blur = K == 1
os.makedirs(OUT, exist_ok=True)
if STILL:
    scene.frame_set((f0 + f1) // 2)
    os.makedirs(os.path.join(OUT, 'preview'), exist_ok=True)
    scene.render.filepath = os.path.join(OUT, 'preview', f'{SHOT}.png')
    bpy.ops.render.render(write_still=True)
else:
    scene.render.image_settings.file_format = 'FFMPEG'
    scene.render.ffmpeg.format = 'MPEG4'
    scene.render.ffmpeg.codec = 'H264'
    scene.render.ffmpeg.constant_rate_factor = 'HIGH'
    scene.render.filepath = os.path.join(OUT, f'{SHOT}.mp4')
    bpy.ops.render.render(animation=True)
print('done', SHOT, f0, f1)
