# 90秒の動画を1本につなぐ（優矢）
# 使い方: python3 video/compose.py   →  video/out/kuro_demo.mp4
# 3D カットは video/render_all.sh で先に書き出しておく。文字・図・ターミナルの場面はここで Pillow で描く。
import os, shutil, subprocess, math
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'video', 'out')
TMP = os.path.join(OUT, 'build')  # 途中の絵。毎回消して作り直し、最後にも消す
shutil.rmtree(TMP, ignore_errors=True)
os.makedirs(TMP, exist_ok=True)
W, H, FPS = 1920, 1080, 30
BG = (5, 8, 20)
AV = '/System/Library/Fonts/Avenir Next.ttc'
MENLO = '/System/Library/Fonts/Menlo.ttc'
HIRA = '/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc'
HIRA_B = '/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc'


def font(path, size, index=0):
    return ImageFont.truetype(path, size, index=index)


F_HEAVY = lambda s: font(AV, s, 8)
F_BOLD = lambda s: font(AV, s, 0)
F_MED = lambda s: font(AV, s, 5)
F_REG = lambda s: font(AV, s, 7)
F_MONO = lambda s: font(MENLO, s, 0)
F_MONO_B = lambda s: font(MENLO, s, 1)
ORANGE, RED, GREEN, WHITE, GREY, BLUE = (255, 149, 0), (255, 70, 60), (60, 230, 130), (240, 244, 255), (140, 150, 175), (120, 170, 255)


def glow(img, radius=14, strength=1.6):
    """明るい部分をぼかして足し、ネオンのように光らせる"""
    blur = img.filter(ImageFilter.GaussianBlur(radius))
    out = Image.alpha_composite(Image.new('RGBA', img.size, (0, 0, 0, 0)), blur)
    for _ in range(int(strength)):
        out = Image.alpha_composite(out, blur)
    return Image.alpha_composite(out, img)


def text_center(d, xy, s, f, fill):
    w = d.textlength(s, font=f)
    d.text((xy[0] - w / 2, xy[1]), s, font=f, fill=fill)


def caption_png(name, text):
    """画面下の字幕（ナレーションの代わり）"""
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    f = F_MED(46)
    w = d.textlength(text, font=f)
    d.rounded_rectangle((W / 2 - w / 2 - 36, H - 168, W / 2 + w / 2 + 36, H - 84), 18, fill=(0, 0, 0, 150))
    text_center(d, (W / 2, H - 156), text, f, WHITE)
    p = os.path.join(TMP, f'cap_{name}.png')
    img.save(p)
    return p


def attribution_png():
    """Google の実写3Dタイルの表記（利用条件で必須）"""
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((24, H - 64, 640, H - 20), 10, fill=(0, 0, 0, 120))
    arial = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
    d.text((40, H - 58), 'Google', font=font(arial, 26) if os.path.exists(arial) else F_BOLD(26), fill=WHITE)
    d.text((150, H - 54), 'Imagery ©2026 Google · Map data ©2026 Google', font=F_REG(22), fill=WHITE)
    p = os.path.join(TMP, 'attribution.png')
    img.save(p)
    return p


def title_png():
    img = Image.new('RGBA', (W, H), (2, 4, 12, 150))
    lay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    text_center(d, (W / 2, 330), 'SKYRAIL', F_HEAVY(200), WHITE)
    text_center(d, (W / 2, 650), 'A timetable compiler for fixed, subway-grade drone airspace', F_MED(50), WHITE)
    text_center(d, (W / 2, 735), 'For city governments and UTM operators  ·  We never fly the drones ourselves', F_REG(36), GREY)
    img = Image.alpha_composite(img, glow(lay, 10, 1))
    p = os.path.join(TMP, 'title.png')
    img.save(p)
    return p


def end_card_frames(n):
    d0 = os.path.join(TMP, 'endcard')
    os.makedirs(d0, exist_ok=True)
    lay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    text_center(d, (W / 2, 290), 'SKYRAIL', F_HEAVY(180), WHITE)
    text_center(d, (W / 2, 520), 'Subway-grade stability for the sky.', F_MED(58), ORANGE)
    text_center(d, (W / 2, 640), 'github.com/kobagaku61916-dot/c0mpiled-15', F_MONO(36), GREY)
    text_center(d, (W / 2, 720), 'c0mpiled-15  ·  Shibuya  ·  AI for Local Governments', F_REG(34), GREY)
    text_center(d, (W / 2, 790), 'Gaku Kobayashi · Yuya Itonaga · Tetta Fujii', F_REG(34), GREY)
    credit = os.path.join(ROOT, 'video', 'audio', 'music_credit.txt')  # 曲の作者表記（CC BY などで必要なとき）
    if os.path.exists(credit) and os.path.exists(os.path.join(ROOT, 'video', 'audio', 'music.mp3')):
        text_center(d, (W / 2, 900), open(credit, encoding='utf-8').read().strip(), F_REG(26), GREY)
    text_center(d, (W / 2, 945), 'Imagery ©2026 Google · Map data ©2026 Google · Buildings: PLATEAU (MLIT)', F_REG(24), GREY)
    text_center(d, (W / 2, 985), 'Drone geometry: DJI Matrice 400 3D model (DJI). Not affiliated with DJI.', F_REG(22), GREY)
    frame = Image.alpha_composite(Image.new('RGBA', (W, H), (*BG, 255)), glow(lay, 10, 1)).convert('RGB')
    frame.save(os.path.join(d0, 'still.png'))
    return os.path.join(d0, 'still.png')


# ---- 工場の図（10秒）: SPEC → generate → physics → visual → SHIP、FAIL なら feedback で戻る ----
def factory_frames(seconds=10):
    d0 = os.path.join(TMP, 'factory')
    os.makedirs(d0, exist_ok=True)
    boxes = [('SPEC.md', 'a human edits one file'), ('Generate', 'AI agent (claude -p)'),
             ('Physics gate', 'deterministic, no AI'), ('Visual gate', 'renders + VLM (optional)'), ('SHIP', 'verified timetable')]
    bw, bh, gap, y = 300, 150, 60, 420
    x0 = (W - (len(boxes) * bw + (len(boxes) - 1) * gap)) / 2
    xs = [x0 + i * (bw + gap) for i in range(len(boxes))]
    total = seconds * FPS
    for fi in range(total):
        t = fi / FPS
        lay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(lay)
        text_center(d, (W / 2, 120), 'How it works: a factory, not an app', F_BOLD(64), WHITE)
        text_center(d, (W / 2, 215), 'Humans write the SPEC. AI generates. Deterministic gates verify. It repairs itself until it passes.', F_REG(34), GREY)
        # 状態: 0–3s 箱が出る / 3–5.2s 1周目 → physics FAIL / 5.2–6.6s feedback で戻る / 6.6–9s 2周目 → SHIP
        fail = 4.4 <= t < 6.6
        passed = t >= 7.6
        for i, ((name, sub), x) in enumerate(zip(boxes, xs)):
            a = max(0.0, min(1.0, (t - i * 0.45) / 0.4))
            if a <= 0:
                continue
            col = ORANGE if i in (0, 1) else BLUE
            if i == 2 and fail:
                col = RED
            if i == 2 and passed:
                col = GREEN
            if i == 4:
                col = GREEN if t >= 8.6 else GREY
            alpha = int(255 * a)
            d.rounded_rectangle((x, y, x + bw, y + bh), 22, outline=(*col, alpha), width=5, fill=(10, 14, 30, int(200 * a)))
            text_center(d, (x + bw / 2, y + 30), name, F_BOLD(40), (*WHITE, alpha))
            text_center(d, (x + bw / 2, y + 92), sub, F_REG(24), (*GREY, alpha))
            if i < len(boxes) - 1 and t > i * 0.45 + 0.4:
                ax = x + bw + 8
                d.line((ax, y + bh / 2, ax + gap - 16, y + bh / 2), fill=(*GREY, alpha), width=4)
                d.polygon([(ax + gap - 16, y + bh / 2 - 10), (ax + gap - 4, y + bh / 2), (ax + gap - 16, y + bh / 2 + 10)], fill=(*GREY, alpha))
        # 戻りの矢印（gates → generate）
        if t > 2.4:
            yb = y + bh + 90
            gx, px = xs[1] + bw / 2, (xs[2] + xs[3] + bw) / 2
            c = RED if fail else (*GREY, 200)
            d.line((px, y + bh + 8, px, yb), fill=c, width=4)
            d.line((px, yb, gx, yb), fill=c, width=4)
            d.line((gx, yb, gx, y + bh + 20), fill=c, width=4)
            d.polygon([(gx - 10, y + bh + 24), (gx, y + bh + 8), (gx + 10, y + bh + 24)], fill=c)
            text_center(d, ((gx + px) / 2, yb + 16), 'FAIL: feedback.md (top violations + hints) goes back, the timetable is repaired, up to 3 runs', F_REG(28), c)
        # 光の玉（データの流れ）
        def pos(u):  # u: 0..4 で箱の中心を進む
            i = min(int(u), 3)
            f = u - i
            return xs[i] + bw / 2 + f * (bw + gap), y + bh / 2
        dot = None
        if 3.0 <= t < 4.4:
            dot = pos((t - 3.0) / 1.4 * 2)
        elif 5.2 <= t < 6.6:  # feedback を戻る
            u = (t - 5.2) / 1.4
            gx, px, yb = xs[1] + bw / 2, (xs[2] + xs[3] + bw) / 2, y + bh + 90
            dot = (px + (gx - px) * u, yb)
        elif 6.6 <= t < 8.6:
            dot = pos(1 + (t - 6.6) / 2.0 * 3)
        if dot:
            r = 16
            d.ellipse((dot[0] - r, dot[1] - r, dot[0] + r, dot[1] + r), fill=(255, 255, 255, 255))
        if fail:
            text_center(d, (xs[2] + bw / 2, y - 70), f"{PHYS['stats']['violations_total']} near misses", F_BOLD(36), RED)
        if passed:
            text_center(d, (xs[2] + bw / 2, y - 70), 'PASS · 0 violations', F_BOLD(36), GREEN)
        if t >= 8.6:
            text_center(d, (xs[4] + bw / 2, y - 70), f'headway {SHIP_HEADWAY.rstrip("s")} s', F_BOLD(36), GREEN)
        text_center(d, (W / 2, 900), 'Airspace (routes, layers) is frozen. Only the timetable changes: headways, departures, extra or cancelled trips.', F_REG(32), ORANGE)
        frame = Image.alpha_composite(Image.new('RGBA', (W, H), (*BG, 255)), glow(lay, 8, 1)).convert('RGB')
        frame.save(os.path.join(d0, f'{fi:04d}.png'))
    return os.path.join(d0, '%04d.png')


# 工場の実際の稼働ログ（KURO_GEN=claude で Claude のエージェントが直した回）。無ければ決定的な修復の回を使う
_AGENT = os.path.join(ROOT, 'video', 'data', 'agent', 'timeline.log')
_RAW = [l.rstrip('\n') for l in open(_AGENT if os.path.exists(_AGENT) else os.path.join(ROOT, 'video', 'data', 'rush_timeline.log'), encoding='utf-8')]
# 'generate start' と、エージェントが依頼文の見出しをそのまま返した行（日本語）は映さない
LOG = [l for l in _RAW if 'generate start' not in l and not any(ord(c) > 0x3000 for c in l.split('] ', 1)[-1])
       and l.split('] ', 1)[-1].replace('run-2 generate agent:', '').strip().strip('`')]
AGENT_SAYS = [l.split('generate agent: ', 1)[1] for l in LOG if 'generate agent: ' in l]
_hw = [l for l in LOG if 'SHIP' in l]
SHIP_HEADWAY = _hw[0].split('headway ', 1)[1].split()[0] if _hw else '?'


def _secs(l):
    h, m, s = l[1:9].split(':')
    return int(h) * 3600 + int(m) * 60 + int(s)


TOTAL_S = _secs(_RAW[-1]) - _secs(_RAW[0])  # 工場の開始から出荷まで（秒）
_FP = os.path.join(ROOT, 'video', 'data', 'focus.json')
FOCUS = __import__('json').load(open(_FP)) if os.path.exists(_FP) else None
PHYS = __import__('json').load(open(os.path.join(ROOT, 'video', 'data', 'rush_fail_physics.json'), encoding='utf-8'))
_RF = __import__('json').load(open(os.path.join(ROOT, 'video', 'data', 'rush_fail.json'), encoding='utf-8'))
OD = any('path' in t for t in _RF['trips'])  # 車道上空の経路（gakuさんの OD モード）で作ったデータか
_ODT = {t['id']: (t['stops'][0]['station'], t['stops'][-1]['station']) for t in _RF['trips']}


def log_color(l):
    if 'FAIL' in l:
        return RED
    if 'PASS' in l or 'SHIP' in l:
        return GREEN
    if 'repair' in l or 'feedback' in l:
        return ORANGE
    return WHITE


# ---- SPEC の # を消して npm run demo（8秒） ----
def fit(d, s, f, width=820):
    while s and d.textlength(s, font=f) > width:
        s = s[:-1]
    return s


SPEC_EN = {  # SPEC.md の日本語（名前とコメント）を、画面では英語で見せる
    '渋谷スクランブルスクエア': 'Shibuya Scramble Square', '渋谷ヒカリエ': 'Shibuya Hikarie', 'セルリアンタワー': 'Cerulean Tower',
    '明治神宮・代々木公園': 'Meiji Shrine / Yoyogi Park',
    'headway_s': '# base headway; the factory extends it on FAIL', 'rush_hour_drones': '# <- uncomment for the demo',
    'wind_mps': '# wind: slow down above 5, ground all above 10',
}


def spec_en(l):
    """1行を英語にする。訳せない日本語が残る行は出さない"""
    for ja, en in SPEC_EN.items():
        if not ja.isascii():
            l = l.replace(ja, en)
    if '#' in l and not l.split('#', 1)[1].isascii():  # 日本語のコメントは英語に置き換える
        head = l.split('#', 1)[0] if not l.lstrip().startswith('#') else l[:l.index('#') + 2] + l.split('#', 1)[1].split('#')[0].strip().split()[0] + ' ' + ' '.join(l.split('#', 1)[1].strip().split()[1:2])
        key = next((k for k in SPEC_EN if k.isascii() and k in l), None)
        l = (head.rstrip() + '   ' + SPEC_EN[key]) if key else head.rstrip()
    if l.strip() == "```":
        return None
    return l if l.isascii() or all(ord(c) < 0x3000 for c in l) else None


def terminal_frames(seconds=8):
    d0 = os.path.join(TMP, 'terminal')
    os.makedirs(d0, exist_ok=True)
    spec = [spec_en(l.rstrip('\n')) for l in open(os.path.join(ROOT, 'video', 'data', 'spec_excerpt.txt'), encoding='utf-8')]
    spec = [l for l in spec if l is not None]
    spec = [l for l in spec if not l.startswith('```')]
    ri = next(i for i, l in enumerate(spec) if 'rush_hour_drones' in l)
    fs, fm = font(HIRA, 26), F_MONO(26)
    cmd = '$ KURO_GEN=claude bash factory/orchestrator.sh' if 'repair: claude' in _RAW[0] else '$ npm run demo'
    shown = [l for l in LOG if 'run-2' not in l]  # この場面は FAIL まで
    for fi in range(seconds * FPS):
        t = fi / FPS
        img = Image.new('RGBA', (W, H), (*BG, 255))
        d = ImageDraw.Draw(img)
        # 左: SPEC.md
        d.rounded_rectangle((60, 90, 930, 990), 16, fill=(14, 18, 34, 255), outline=(40, 50, 80, 255), width=2)
        d.text((90, 110), 'SPEC.md  — the only human input', font=F_BOLD(30), fill=ORANGE)
        for i, l in enumerate(spec):
            yy = 190 + i * 46
            if i == ri:
                on = t >= 1.6
                l = l.replace('# rush_hour_drones', 'rush_hour_drones') if on else l.replace('rush_hour_drones', '# rush_hour_drones', 1) if '# rush' not in l else l
                if on:
                    d.rectangle((70, yy - 6, 920, yy + 38), fill=(70, 45, 0, 255))
                d.text((90, yy), fit(d, l, fs), font=fs, fill=ORANGE if on else GREY)
            else:
                d.text((90, yy), fit(d, l, fs), font=fs, fill=(170, 180, 205))
        # 右: ターミナル
        d.rounded_rectangle((970, 90, 1860, 990), 16, fill=(8, 10, 18, 255), outline=(40, 50, 80, 255), width=2)
        for k, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
            d.ellipse((995 + k * 30, 112, 1013 + k * 30, 130), fill=c)
        if t >= 2.4:
            n = min(len(cmd), int((t - 2.4) / 0.025))
            d.text((1000, 160), cmd[:n], font=F_MONO_B(28), fill=WHITE)
        for j, l in enumerate(shown):
            if t >= 3.6 + j * 0.7:
                body = l.split('] ', 1)[-1]
                for k, part in enumerate([body[i:i + 52] for i in range(0, len(body), 52)][:2]):
                    d.text((1000, 220 + j * 92 + k * 34), part, font=fm, fill=log_color(l))
        img.convert('RGB').save(os.path.join(d0, f'{fi:04d}.png'))
    return os.path.join(d0, '%04d.png')


def repair_panel_frames(seconds=7):
    """Before/After の場面の右下に出す、修復から出荷までのログ"""
    d0 = os.path.join(TMP, 'panel')
    os.makedirs(d0, exist_ok=True)
    lines = [l.split('] ', 1)[-1] for l in LOG if 'run-2' in l and 'visual' not in l and 'agent:' not in l]
    lines = [l.replace(' · some gates skipped', '') for l in lines]
    lines.append(f'run-1 FAIL to run-2 SHIP in {TOTAL_S} s')
    fm = F_MONO(26)
    for fi in range(seconds * FPS):
        t = fi / FPS
        img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle((860, 60, 1880, 300), 14, fill=(6, 8, 16, 215), outline=(40, 50, 80, 255), width=2)
        for j, l in enumerate(lines):
            if t >= 0.4 + j * 0.9:
                d.text((885, 85 + j * 50), l[:64], font=fm, fill=GREEN if " to run-2 SHIP" in l else log_color(l))
        img.save(os.path.join(d0, f'{fi:04d}.png'))
    return os.path.join(d0, '%04d.png')


def wrap(d, s, f, width):
    """width に収まるように単語で折り返す"""
    out, cur = [], ''
    for w in s.split():
        nxt = (cur + ' ' + w).strip()
        if d.textlength(nxt, font=f) > width and cur:
            out.append(cur)
            cur = w
        else:
            cur = nxt
    return out + ([cur] if cur else [])


# ---- 差し戻し: 物理ゲートが書いた feedback.md の中身（8秒） ----
def feedback_frames(seconds=8):
    """physics.json の違反をそのまま並べる。hint は数値だけ英語に組み直す"""
    d0 = os.path.join(TMP, 'feedback')
    os.makedirs(d0, exist_ok=True)
    vs = PHYS['violations']
    if FOCUS:  # 映す2便を先頭に
        vs = sorted(vs, key=lambda v: v['trips'] != FOCUS['nearmiss']['trips'])
    vs = vs[:6]
    st = PHYS['stats']
    fm, fmb, fh = F_MONO(25), F_MONO_B(25), F_MONO(23)
    for fi in range(seconds * FPS):
        t = fi / FPS
        img = Image.new('RGBA', (W, H), (*BG, 255))
        d = ImageDraw.Draw(img)
        d.text((90, 70), 'Physics gate output  ·  no AI, plain code, same input gives the same answer', font=F_BOLD(40), fill=WHITE)
        d.text((90, 132), f"checked {st['drones']} drones x {st['trips']} trips, every {st['dt_s']} s: {st['samples']:,} positions in {PHYS['duration_ms']} ms",
               font=F_REG(30), fill=GREY)
        d.rounded_rectangle((70, 200, 1850, 1000), 16, fill=(10, 13, 26, 255), outline=(40, 50, 80, 255), width=2)
        d.text((100, 222), 'factory/logs/run-1/feedback.md', font=F_MONO_B(26), fill=ORANGE)
        d.text((1000, 222), f"FAIL  near_miss x{st['by_type']['near_miss']}  building 0  no_fly 0  layer 0", font=fmb, fill=RED)
        for i, v in enumerate(vs):
            if t < 0.5 + i * 0.45:
                continue
            yy = 290 + i * 112
            a, b = v['trips']
            line = v['hint'].split(' 線 ')[0] + ' line ' + ('down' if ' down ' in v['hint'] else 'up') if not OD else ''
            p = v['pos']
            d.text((100, yy), f"near_miss  {a} / {b}  t={v['t']}s  at ({p['x']:.0f}, {p['y']:.0f}, {p['z']:.0f})", font=fm, fill=WHITE)
            d.text((1260, yy), f"{v['distance_m']} m apart", font=fmb, fill=RED)
            gap = '?' if OD else v['hint'].split('発車間隔が ')[1].split(' 秒')[0] if '発車間隔が ' in v['hint'] else '?'
            if OD:
                (fa, ta), (fb, tb) = _ODT.get(a, ('?', '?')), _ODT.get(b, ('?', '?'))
                d.text((130, yy + 40), f"hint: {fa}>{ta} meets {fb}>{tb}. Airways stay; delay or reroute the later drone.", font=fh, fill=ORANGE)
            else:
                d.text((130, yy + 40), f"hint: {line}, {b} catches {a} in a gust (departure gap {gap} s). "
                                        f"Raise headway_s 120 to {v['needs_headway_s']}+ s.", font=fh, fill=ORANGE)
        if t >= 4.0:
            d.rounded_rectangle((70, 1012 - 4, 1850, 1066), 12, fill=(40, 26, 0, 255))
            text_center(d, (W / 2, 1018), 'Which pair, where, how close, and the fix. This file is the only thing sent back to the AI.', F_MED(32), ORANGE)
        img.convert('RGB').save(os.path.join(d0, f'{fi:04d}.png'))
    return os.path.join(d0, '%04d.png')


# ---- 修復: Claude のエージェントと、触ってよい範囲（9秒） ----
def agent_frames(seconds=9):
    d0 = os.path.join(TMP, 'agent')
    os.makedirs(d0, exist_ok=True)
    fm, fmb = F_MONO(26), F_MONO_B(26)
    cmd = '$ claude -p  < SPEC.md + feedback.md'
    after = [(f'edit  engine/overrides.json   {{"headway_s": {SHIP_HEADWAY.rstrip("s")}}}', BLUE),
             ('run   node engine/build.mjs   network.json rebuilt', BLUE)]
    for fi in range(seconds * FPS):
        t = fi / FPS
        img = Image.new('RGBA', (W, H), (*BG, 255))
        d = ImageDraw.Draw(img)
        d.text((80, 60), 'run-2  ·  Generate: the AI repairs the timetable', font=F_BOLD(44), fill=WHITE)
        # 左: エージェントの端末
        d.rounded_rectangle((60, 150, 1180, 1000), 16, fill=(8, 10, 18, 255), outline=(40, 50, 80, 255), width=2)
        for k, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
            d.ellipse((85 + k * 30, 172, 103 + k * 30, 190), fill=c)
        n = min(len(cmd), int(max(0, t - 0.3) / 0.035))
        d.text((90, 225), cmd[:n], font=fmb, fill=WHITE)
        yy = 300
        if t >= 1.8:
            d.text((90, yy), 'Claude:', font=fmb, fill=ORANGE)
            yy += 46
            for j, s in enumerate(AGENT_SAYS):
                if t >= 2.0 + j * 0.8:
                    for part in wrap(d, s, fm, 1040):
                        d.text((110, yy), part, font=fm, fill=ORANGE)
                        yy += 38
                    yy += 12
        yy = max(yy, 600)
        for j, (s, c) in enumerate(after):
            if t >= 4.0 + j * 0.6:
                for part in wrap(d, s, fm, 1060):
                    d.text((90, yy), part, font=fm, fill=c)
                    yy += 38
                yy += 10
        if t >= 5.6:
            d.text((90, yy + 20), 'back to the gates  (airways and altitudes untouched)', font=fm, fill=GREY)
        # 右: ガードレール
        if t >= 1.0:
            x0 = 1220
            d.rounded_rectangle((x0, 150, 1860, 1000), 16, fill=(12, 16, 32, 255), outline=(40, 50, 80, 255), width=2)
            d.text((x0 + 30, 175), 'Guardrails', font=F_BOLD(40), fill=WHITE)
            rows = [('MAY EDIT', GREEN, ['engine/overrides.json', 'engine/*.mjs (timetable code)']),
                    ('LOCKED', RED, ['SPEC.md  (the human\'s intent)', 'tests/  and  factory/ gates', 'airways and altitude layers'])]
            y = 255
            for label, col, items in rows:
                d.text((x0 + 30, y), label, font=F_BOLD(30), fill=col)
                y += 48
                for it in items:
                    d.text((x0 + 50, y), it, font=F_MONO(24), fill=WHITE)
                    y += 40
                y += 26
            for s in ['The gates are code, not a model.', 'The AI cannot talk its way past them.',
                      'Up to 3 runs, then a human is called.', 'Every step goes to timeline.log.']:
                d.text((x0 + 30, y), s, font=F_REG(28), fill=GREY)
                y += 44
        img.convert('RGB').save(os.path.join(d0, f'{fi:04d}.png'))
    return os.path.join(d0, '%04d.png')


def _rush_drones():
    for l in open(os.path.join(ROOT, 'video', 'data', 'spec_excerpt.txt'), encoding='utf-8'):
        if 'rush_hour_drones' in l:
            return int(l.split(':', 1)[1].split('#')[0])
    return 0


def _nm():
    """映すニアミス（nearmiss・fixed のカメラと同じ2便。focus.json があればそれ）"""
    vs = [v for v in PHYS['violations'] if v['type'] == 'near_miss']
    want = FOCUS['nearmiss']['trips'] if FOCUS else ['G-011', 'G-012']
    return next((v for v in vs if v['trips'] == want), vs[0] if vs else None)


def pass_gap(a='G-011', b='G-012', at=(800.7, 547.1)):
    """修復後のダイヤで、ニアミスした2便が同じ場所を通る時刻の差（秒）"""
    import json
    if FOCUS and FOCUS['fixed'].get('gap_s') is not None:
        return FOCUS['fixed']['gap_s']
    s = json.load(open(os.path.join(ROOT, 'video', 'data', 'rush_fixed.samples.json')))
    ts = []
    for tid in (a, b):
        pts = next(t for t in s['trips'] if t['id'] == tid)['pts']
        ts.append(min(pts, key=lambda q: math.hypot(q[1] - at[0], q[3] - at[1]))[0])
    return abs(ts[1] - ts[0])


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        print(' '.join(cmd))
        print(r.stderr[-2000:])
        raise SystemExit(1)


TIMELINE = []  # [(場面名, 長さ)]。音を置く時刻の計算に使う


def segment(name, src, dur, start=0.0, captions=(), overlays=(), seq_overlays=(), image=False, fade=0.35, overlays_extra=()):
    """src を start から dur 秒切り出し、字幕・重ね絵を載せて 1 本の mp4 にする"""
    cmd = ['ffmpeg', '-y', '-loglevel', 'error']
    if image == 'seq':
        cmd += ['-framerate', str(FPS), '-i', src]
    elif image == 'still':
        cmd += ['-loop', '1', '-framerate', str(FPS), '-t', str(dur), '-i', src]
    else:
        cmd += ['-ss', str(start), '-t', str(dur), '-i', src]
    items = list(overlays_extra) + [(caption_png(f'{name}{i}', txt), a, b) for i, (a, b, txt) in enumerate(captions)] + list(overlays)
    for p, a, b in items:
        cmd += ['-loop', '1', '-framerate', str(FPS), '-t', str(dur), '-i', p]
    for p, a in seq_overlays:
        cmd += ['-framerate', str(FPS), '-itsoffset', str(a), '-i', p]
    fc = [f'[0:v]fps={FPS},scale={W}:{H},setpts=PTS-STARTPTS,format=yuv420p[v0]']
    cur = 'v0'
    for k, (p, a, b) in enumerate(items, start=1):
        fc.append(f'[{k}:v]format=rgba,fade=t=in:st={a}:d=0.4:alpha=1,fade=t=out:st={b - 0.4}:d=0.4:alpha=1[o{k}]')
        fc.append(f"[{cur}][o{k}]overlay=0:0:enable='between(t,{a},{b})'[v{k}]")
        cur = f'v{k}'
    base = len(items) + 1
    for j, (p, a) in enumerate(seq_overlays):
        k = base + j
        fc.append(f'[{cur}][{k}:v]overlay=0:0:eof_action=repeat[s{k}]')
        cur = f's{k}'
    fc.append(f'[{cur}]fade=t=in:st=0:d={fade},fade=t=out:st={dur - fade}:d={fade},format=yuv420p[out]')
    TIMELINE.append((name, dur))
    out = os.path.join(TMP, f'seg_{name}.mp4')
    cmd += ['-filter_complex', ';'.join(fc), '-map', '[out]', '-t', str(dur), '-r', str(FPS),
            '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', out]
    run(cmd)
    print('segment', name)
    return out


def clip(name):
    return os.path.join(OUT, f'{name}.mp4')


ROADS_VIDEO = os.path.join(ROOT, 'app', 'public', 'videos', 'shibuya-road-routes.mp4')  # てったが撮った車道上空の経路


def roads_clip(start=24, dur=6):
    """てったの動画から、日本語の表示（見出し・下の帯・高度の図）が入らない範囲を切り出して拡大する"""
    out = os.path.join(TMP, 'roads.mp4')
    run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', str(start), '-t', str(dur), '-i', ROADS_VIDEO,
         '-vf', f'crop=1404:790:0:190,scale={W}:{H}:flags=lanczos', '-an', '-c:v', 'libx264', '-crf', '16', out])
    return out


def credit_png(name, text):
    """左下の出典（attribution_png と同じ位置）"""
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    f = F_REG(22)
    d.rounded_rectangle((24, H - 64, 56 + d.textlength(text, font=f), H - 20), 10, fill=(0, 0, 0, 120))
    d.text((40, H - 54), text, font=f, fill=WHITE)
    p = os.path.join(TMP, f'credit_{name}.png')
    img.save(p)
    return p


# ---- 音: 場面ごとの効果音（場面の何秒目に、どの音を、どの音量で）と音楽の雰囲気 ----
def sfx_plan():
    term_cmd = 47
    shown = [l for l in LOG if 'run-2' not in l]
    plan = {
        '01_fly': [(0.0, 'whoosh', 0.55), (2.2, 'whoosh', 0.45), (4.3, 'whoosh', 0.5)],
        '02_title': [(0.3, 'boom', 0.9)],
        '03_overview': [(0.0, 'whoosh', 0.5)],
        '04_factory': [(i * 0.45, 'tick', 0.5) for i in range(5)] + [(4.4, 'fail', 0.6), (5.2, 'whoosh', 0.4), (7.6, 'pass', 0.6), (8.6, 'ship', 0.6)],
        '05_terminal': [(2.4 + i * 0.075, 'key', 0.5) for i in range(int(term_cmd * 0.025 / 0.075))]
                       + [(3.6 + j * 0.7, 'fail' if 'FAIL' in l else 'blip', 0.55) for j, l in enumerate(shown)],
        '06_rush': [(0.0, 'whoosh', 0.5)],
        '07_nearmiss': [(0.3, 'alarm', 0.6)],
        '08_feedback': [(0.5 + i * 0.45, 'blip', 0.45) for i in range(min(6, len(PHYS['violations'])))],
        '09_agent': [(0.3 + i * 0.1, 'key', 0.45) for i in range(12)] + [(2.0, 'blip', 0.5), (2.8, 'blip', 0.5), (4.0, 'tick', 0.5), (4.6, 'tick', 0.5)],
        '10_fixed': [(0.4, 'blip', 0.5), (1.3, 'pass', 0.6), (2.2, 'ship', 0.6), (3.1, 'blip', 0.5)],
        '11_finale': [(0.0, 'whoosh', 0.5)],
        '12_end': [(0.3, 'boom', 0.6)],
    }
    mood = {'01': 'calm', '02': 'calm', '03': 'calm', '04': 'factory', '05': 'tension', '06': 'tension', '07': 'tension',
            '08': 'tension', '09': 'build', '10': 'resolve', '11': 'resolve', '12': 'end'}
    return plan, mood


def add_sound(silent, final, V):
    import audio
    starts, t = {}, 0.0
    for name, dur in TIMELINE:
        starts[name] = (t, dur)
        t += dur
    total = t
    plan, mood = sfx_plan()
    lib = audio.sfx_files(TMP)
    fx = [(starts[n][0] + at, lib[snd], g) for n, evs in plan.items() if n in starts for at, snd, g in evs]
    sections = [(starts[n][0], starts[n][0] + starts[n][1], mood.get(n[:2], 'calm')) for n, _ in TIMELINE]
    voice = audio.narration(TMP, starts, V)
    audio.mix(silent, total, audio.music(TMP, sections, total), voice, fx, final)
    print('sound: narration', len(voice), 'lines, sfx', len(fx))


if __name__ == '__main__':
    segs = []
    ATT = attribution_png()
    att = lambda d: [(ATT, 0.0, d)]
    hw = SHIP_HEADWAY.rstrip('s')
    V = dict(rush=_rush_drones(), nm_count=PHYS['stats']['violations_total'], nm_dist=_nm()['distance_m'] if _nm() else '?',
             headway=hw, gap=pass_gap(), total=TOTAL_S)  # 字幕とナレーションに入る数字
    # 90秒の配分: つかみ 13s / 固定空路 7s / 工場 46s（図・SPEC・3D の FAIL・差し戻し・AI 修復・PASS） / 締め 13s
    segs.append(segment('01_fly', clip('flythrough'), 6, overlays_extra=att(6), captions=[(0.6, 5.8, "Tokyo's subway moves millions a day without a single collision.")]))
    segs.append(segment('02_title', clip('station'), 8, overlays_extra=att(8), start=4, overlays=[(title_png(), 0.3, 7.8)]))
    segs.append(segment('03_overview', clip('overview'), 10, overlays_extra=att(10), start=1, captions=[
        (0.3, 4.9, 'Fixed airways above the streets, on three altitude layers, like subway tracks.'),
        (5.1, 9.8, 'Routes never move, so the sky has a known capacity.')]))
    segs.append(segment('04_factory', factory_frames(10), 10, image='seq'))
    segs.append(segment('05_terminal', terminal_frames(7), 7, image='seq', captions=[
        (0.3, 3.2, f'Demand spikes. A human changes one line: +{V["rush"]} drones.'),
        (3.4, 6.8, 'The factory compiles a new timetable and tests it.')]))
    segs.append(segment('06_rush', clip('rushfail'), 5, overlays_extra=att(5), start=3, captions=[
        (0.3, 4.8, f'Physics gate: every pair of drones, every half second. {V["nm_count"]} near misses.')]))
    segs.append(segment('07_nearmiss', clip('nearmiss'), 5, overlays_extra=att(5), start=1.5, captions=[
        (0.3, 4.8, f'Two drones, {V["nm_dist"]} m apart. Caught before anything flies.')]))
    segs.append(segment('08_feedback', feedback_frames(7), 7, image='seq'))
    segs.append(segment('09_agent', agent_frames(8), 8, image='seq', captions=[
        (5.0, 7.8, 'The AI may change the timetable. Never the rules that judge it.')]))
    segs.append(segment('10_fixed', clip('fixed'), 9, overlays_extra=att(9), start=0.6, seq_overlays=[(repair_panel_frames(9), 0)], captions=[
        (0.3, 8.8, f'Same pair, same place: now {V["gap"]} s apart. 0 near misses. Shipped.')]))
    segs.append(segment('11_finale', clip('finale'), 10, overlays_extra=att(10), captions=[
        (0.3, 4.8, 'More drones or new no-fly zones: the factory loops until the timetable passes.'),
        (5.0, 9.8, f'The airways stay fixed. A verified timetable ships in {TOTAL_S} seconds.')]))
    segs.append(segment('12_end', end_card_frames(1), 5, image='still', fade=0.6))
    lst = os.path.join(TMP, 'list.txt')
    open(lst, 'w').write(''.join(f"file '{s}'\n" for s in segs))
    final = os.path.join(OUT, 'kuro_demo.mp4')
    silent = os.path.join(TMP, 'silent.mp4')
    run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', silent])
    add_sound(silent, final, V)
    shutil.rmtree(TMP, ignore_errors=True)
    print('final', final)
