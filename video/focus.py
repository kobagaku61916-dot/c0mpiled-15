# 動画のカメラを向ける場所と時間を、データから決める（優矢）。空路が変わっても手で直さなくてよいように
# 使い方: python3 video/focus.py  →  video/data/focus.json（shot.py と compose.py が読む）
#   hub       便がいちばん集まる場所（引きのカットの中心）
#   nearmiss  修復前のニアミスのうち、hub に近くて一番近づいた2便
#   fixed     同じ2便が、修復後に同じ場所を通る時刻と、その時間差
#   chase     平常時に hub の近くを長く飛ぶ便と、追いかける時間帯
import json, math, os

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
load = lambda n: json.load(open(os.path.join(D, n)))
normal, fail, fixed = (load(f'{n}.samples.json') for n in ('normal', 'rush_fail', 'rush_fixed'))
phys = load('rush_fail_physics.json')


def pts(data):
    return [(p[1], p[3]) for tr in data['trips'] for p in tr['pts']]


# hub: 修復前のラッシュで、半径 500m に入る点が一番多い場所（200m 格子で探す）
P = pts(fail)
best = max(((x, z) for x in range(-3000, 3001, 200) for z in range(-3000, 5001, 200)),
           key=lambda c: sum(1 for px, pz in P if (px - c[0]) ** 2 + (pz - c[1]) ** 2 < 500 ** 2))
hub = [sum(px for px, pz in P if math.dist((px, pz), best) < 500) / max(1, sum(1 for q in P if math.dist(q, best) < 500)),
       sum(pz for px, pz in P if math.dist((px, pz), best) < 500) / max(1, sum(1 for q in P if math.dist(q, best) < 500))]

# ニアミス: hub から 400m 以内で、水平距離が一番短いもの
nms = [v for v in phys['violations'] if v['type'] == 'near_miss']
near = [v for v in nms if math.dist((v['pos']['x'], v['pos']['z']), hub) < 400] or nms
def closest(data, tid, where):
    tr = next((t for t in data['trips'] if t['id'] == tid), None)
    if not tr:
        return None
    p = min(tr['pts'], key=lambda p: math.dist((p[1], p[3]), where))
    return p[0], math.dist((p[1], p[3]), where)


def fixed_gap(v):
    w = (v['pos']['x'], v['pos']['z'])
    a, b = (closest(fixed, i, w) for i in v['trips'])
    return abs(a[0] - b[0]) if a and b and a[1] < 60 and b[1] < 60 else -1


# 2m 未満まで近づいたもののうち、修復後の時間差が一番はっきり見えるもの
close = [v for v in near if v['distance_m'] < 2] or near
nm = min(close, key=lambda v: (abs(fixed_gap(v) - 25) if fixed_gap(v) >= 12 else 999, v['distance_m']))  # 修復後に 1 場面に収まる差（25 秒前後）
at = (nm['pos']['x'], nm['pos']['z'])
ta, tb = (closest(fixed, i, at) for i in nm['trips'])
fixed_info = None
if ta and tb and ta[1] < 60 and tb[1] < 60:  # 2便とも修復後も同じ場所を通る
    fixed_info = dict(trips=nm['trips'], t=[ta[0], tb[0]], gap_s=round(abs(ta[0] - tb[0])),
                      window=[min(ta[0], tb[0]) - 12, max(ta[0], tb[0]) + 12])
else:  # 別経路に回された: その場所を通る修復後の便を数えて見せる
    fixed_info = dict(trips=nm['trips'], t=None, gap_s=None, rerouted=True, window=[nm['t'] - 15, nm['t'] + 35])

# 追いかけ: 平常時の便のうち、hub から 1.2km 以内の点が一番多い便
ch = max([t for t in normal['trips'] if t['line'] != 'L60'] or normal['trips'], key=lambda t: sum(1 for p in t['pts'] if math.dist((p[1], p[3]), hub) < 1200))
inside = [p[0] for p in ch['pts'] if math.dist((p[1], p[3]), hub) < 1200]
c0 = max(ch['pts'][0][0] + 3, inside[0] - 10)
chase = dict(trip=ch['id'], window=[c0, min(ch['pts'][-1][0] - 2, c0 + 80)])

# 冒頭: ビルの間を抜ける。60m の層（ビルの谷間）を飛ぶ便のうち、渋谷の高いビルの近くを一番長く飛ぶ 60 秒
def fly_pick():
    best = None
    for data, name in ((normal, 'normal'), (fixed, 'rush_fixed'), (fail, 'rush_fail')):
        for tr in data['trips']:
            if tr['line'] != 'L60':
                continue
            ps = tr['pts']
            for i in range(0, max(1, len(ps) - 60), 5):
                w = ps[i:i + 60]
                score = sum(1 for p in w if math.dist((p[1], p[3]), hub) < 600 and p[2] < 75)
                if not best or score > best[0]:
                    best = (score, name, tr['id'], [w[0][0], w[-1][0]])
    return dict(data=best[1], trip=best[2], window=best[3]) if best else None


fly = fly_pick()

# 時間帯: 引きのカットはラッシュの便が一番多い時刻のまわり
def busiest(data, span):
    ts = [p[0] for tr in data['trips'] for p in tr['pts']]
    t0, t1 = min(ts), max(ts)
    c = max(range(int(t0), int(t1) + 1, 10), key=lambda t: sum(1 for x in ts if abs(x - t) < span / 2))
    return [max(t0, c - span / 2), max(t0, c - span / 2) + span]


span = lambda data: [min(p[0] for tr in data['trips'] for p in tr['pts']), max(p[0] for tr in data['trips'] for p in tr['pts'])]
out = dict(hub=[round(hub[0], 1), round(hub[1], 1)],
           nearmiss=dict(trips=nm['trips'], t=nm['t'], pos=[nm['pos']['x'], nm['pos']['y'], nm['pos']['z']], distance_m=nm['distance_m']),
           fixed=fixed_info, chase=chase, fly=fly,
           normal_span=span(normal), rush_window=busiest(fail, 270), fixed_window=busiest(fixed, 300))
json.dump(out, open(os.path.join(D, 'focus.json'), 'w'), indent=1)
print(json.dumps(out))
