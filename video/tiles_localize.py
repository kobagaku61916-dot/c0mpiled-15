# ダウンロードした glb の node 行列を、渋谷駅原点のローカル座標に書き換える（優矢）
# Blender は glTF の y-up を z-up に直す（C）。3D Tiles の ECEF も同じ変換なので、
# 新しい行列 N' = C^-1 · T_enu · C · N を倍精度で計算して書き戻せば、Blender に入れたときに原点近くの小さな値になる。
import json, os, struct, sys
import numpy as np
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiles')
meta = json.load(open(os.path.join(D, 'tiles.json')))
R, O = np.array(meta['enu_rows']), np.array(meta['origin_ecef'])
T = np.eye(4); T[:3, :3] = R; T[:3, 3] = -R @ O
C = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], float)
Ci = np.linalg.inv(C)
for name in meta['files']:
    p = os.path.join(D, name)
    b = open(p, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    rest = b[20 + jl:]
    roots = set(range(len(j['nodes']))) - {c for n in j['nodes'] for c in n.get('children', [])}
    for i in roots:
        n = j['nodes'][i]
        N = np.array(n['matrix'], float).reshape(4, 4).T if 'matrix' in n else np.eye(4)
        if 'translation' in n:
            N[:3, 3] = n.pop('translation')
        M = Ci @ T @ C @ N
        n['matrix'] = [float(v) for v in M.T.reshape(-1)]
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    body = struct.pack('<I', len(js)) + b'JSON' + js + rest
    open(p, 'wb').write(b[:8] + struct.pack('<I', 12 + len(body)) + body)
print('localized', len(meta['files']))
