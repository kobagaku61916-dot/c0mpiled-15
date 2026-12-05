# Google Photorealistic 3D Tiles を渋谷の範囲だけ取ってくる（優矢）
# 使い方: python3 video/tiles_fetch.py [--dry]
#   キーはキーチェーン kuro-google-maptiles から読む（画面に出さない）
#   video/tiles/ を毎回消してから取り直し、tiles.json（ファイルと ECEF→ローカル変換）を書く
# 注意: 映像には Google のロゴとデータ提供元の表記を入れること（利用条件）
import json, math, os, shutil, subprocess, sys, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUTDIR = os.path.join(ROOT, 'video', 'tiles')
DRY = '--dry' in sys.argv
KEY = subprocess.run(['security', 'find-generic-password', '-s', 'kuro-google-maptiles', '-w'],
                     capture_output=True, text=True, check=True).stdout.strip()
BASE = 'https://tile.googleapis.com'

# 渋谷駅を原点にした ENU（x=東, y=北, z=上）
LAT, LON, H0 = 35.658, 139.7016, 40.0
A, F = 6378137.0, 1 / 298.257223563
E2 = F * (2 - F)


def ecef(lat, lon, h):
    la, lo = math.radians(lat), math.radians(lon)
    n = A / math.sqrt(1 - E2 * math.sin(la) ** 2)
    return ((n + h) * math.cos(la) * math.cos(lo), (n + h) * math.cos(la) * math.sin(lo), (n * (1 - E2) + h) * math.sin(la))


O = ecef(LAT, LON, H0)
la, lo = math.radians(LAT), math.radians(LON)
R = [[-math.sin(lo), math.cos(lo), 0],
     [-math.sin(la) * math.cos(lo), -math.sin(la) * math.sin(lo), math.cos(la)],
     [math.cos(la) * math.cos(lo), math.cos(la) * math.sin(lo), math.sin(la)]]


def to_enu(p):
    d = [p[i] - O[i] for i in range(3)]
    return [sum(R[r][c] * d[c] for c in range(3)) for r in range(3)]


# 取る範囲は network.json の駅と航路から決める（空路が増えても自動で広がる）
#   詳しく取る場所 = 各駅と航路の中間点、ざっくり取る範囲 = 全体を 1.5km 広げた四角
_net = json.load(open(os.path.join(ROOT, 'video', 'data', 'normal.json')))
_pts = [(st['pos'][0], st['pos'][1]) for st in _net['stations']]
for _l in _net['lines']:
    for _tr in _l['tracks'].values():
        _pts += [(p[0], p[2]) for p in _tr]
FOCUS = [(st['pos'][0], st['pos'][1]) for st in _net['stations']]
_m = 1500
REGION = (min(p[0] for p in _pts) - _m, max(p[0] for p in _pts) + _m,
          min(p[1] for p in _pts) - _m, max(p[1] for p in _pts) + _m)  # x0, x1, y0, y1（ENU, m）


def wanted_error(cx, cy):
    """この場所で許すタイルの粗さ（m）。寄りの場所ほど細かく"""
    d = min(math.hypot(cx - fx, cy - fy) for fx, fy in FOCUS)
    return max(2.5, d / 45)


def get(url):
    sep = '&' if '?' in url else '?'
    with urllib.request.urlopen(f'{url}{sep}key={KEY}', timeout=60) as r:
        return r.read()


def expand(url):
    """サブツリーの json を1つ読み、取る glb と次に読む json を返す"""
    ts = json.loads(get(url))
    glbs, subs = [], []
    session = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get('session', [None])[0]
    stack = [ts['root']]
    while stack:
        node = stack.pop()
        box = node['boundingVolume'].get('box')
        c, half = to_enu(box[:3]), max(math.hypot(*box[3:6]), math.hypot(*box[6:9]), math.hypot(*box[9:12]))
        if half <= 2e5:
            if c[0] + half < REGION[0] or c[0] - half > REGION[1] or c[1] + half < REGION[2] or c[1] - half > REGION[3]:
                continue
            if abs(c[2]) > half + 2000:
                continue
            refine = node.get('geometricError', 0) > wanted_error(c[0], c[1])
        else:
            refine = True
        kids = node.get('children', [])
        content = node.get('content', {}).get('uri')
        if content:
            full = urllib.parse.urljoin(url, content)
            q = urllib.parse.parse_qs(urllib.parse.urlparse(full).query)
            if 'session' in q:
                session = q['session'][0]
            elif session:
                full += ('&' if '?' in full else '?') + 'session=' + session
            if content.split('?')[0].endswith('.json'):
                subs.append(full)
                continue
            if not refine or not kids:
                glbs.append(full)
                continue
        stack.extend(kids)
    return glbs, subs


def walk():
    glbs, level, seen = [], [f'{BASE}/v1/3dtiles/root.json'], 0
    with ThreadPoolExecutor(24) as ex:
        while level:
            seen += len(level)
            nxt = []
            for g, s_ in ex.map(expand, level):
                glbs += g
                nxt += s_
            level = nxt
    return glbs, seen


if __name__ == '__main__':
    glbs, seen = walk()
    print(f'subtrees {seen}, tiles {len(glbs)}', flush=True)
    if DRY:
        sys.exit(0)
    shutil.rmtree(OUTDIR, ignore_errors=True)
    os.makedirs(OUTDIR)

    def dl(i_url):
        i, url = i_url
        p = os.path.join(OUTDIR, f'{i:05d}.glb')
        with open(p, 'wb') as f:
            f.write(get(url))
        return p

    with ThreadPoolExecutor(16) as ex:
        files = list(ex.map(dl, enumerate(glbs)))
    size = sum(os.path.getsize(f) for f in files)
    json.dump({'origin_ecef': O, 'enu_rows': R, 'files': [os.path.basename(f) for f in files]},
              open(os.path.join(OUTDIR, 'tiles.json'), 'w'))
    print(f'downloaded {len(files)} tiles, {size / 1e6:.0f} MB')
