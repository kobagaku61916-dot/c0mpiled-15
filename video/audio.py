# 動画の音（優矢）: ナレーション・効果音・音楽を作って、映像に重ねる。compose.py から呼ぶ
#   ナレーション  video/narration.json の台本を macOS の say で読む（仮）。video/audio/voice/<id>.* があれば録音を使う
#   音楽          video/audio/music.* があればそれを使う（ライセンスを確認した曲）。無ければ場面の雰囲気に合わせて合成する
#   効果音        ffmpeg で合成する。video/audio/sfx/<name>.* があれば差し替える
import glob, json, os, subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
USER = os.path.join(ROOT, 'video', 'audio')  # 人が置く音（録音・曲・効果音）
SR = 44100


def _run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(' '.join(cmd[:6]) + '...\n' + r.stderr[-1500:])
    return r.stdout


def duration(path):
    return float(_run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).strip())


def _user_file(folder, name):
    for ext in ('wav', 'm4a', 'mp3', 'aiff', 'flac'):
        p = os.path.join(USER, folder, f'{name}.{ext}') if folder else os.path.join(USER, f'{name}.{ext}')
        if os.path.exists(p):
            return p
    return None


# ---- ナレーション ----
def narration(tmp, starts, values):
    """台本を読み、[(開始秒, wav, 長さ)] を返す。starts = {場面名: (開始秒, 長さ)}"""
    cfg = json.load(open(os.path.join(ROOT, 'video', 'narration.json'), encoding='utf-8'))
    if not cfg.get('enabled', True):
        return []
    d0 = os.path.join(tmp, 'voice')
    os.makedirs(d0, exist_ok=True)
    lines = [l for l in cfg['lines'] if l['seg'] in starts]
    out = []
    for i, l in enumerate(lines):
        s0, sdur = starts[l['seg']]
        at = s0 + l['at']
        # 使える時間: 次の行が始まるまで、なければ場面の終わりまで
        nxt = lines[i + 1] if i + 1 < len(lines) else None
        limit = (starts[nxt['seg']][0] + nxt['at'] if nxt else s0 + sdur) - at - 0.2
        wav = os.path.join(d0, f"{l['id']}.wav")
        rec = _user_file('voice', l['id'])
        if rec:
            _run(['ffmpeg', '-y', '-loglevel', 'error', '-i', rec, '-ar', str(SR), '-ac', '2', wav])
        else:
            aiff = os.path.join(d0, f"{l['id']}.aiff")
            _run(['say', '-v', cfg['voice'], '-r', str(cfg['rate']), '-o', aiff, l['text'].format(**values)])
            _run(['ffmpeg', '-y', '-loglevel', 'error', '-i', aiff, '-ar', str(SR), '-ac', '2', wav])
        d = duration(wav)
        if d > limit:  # 長すぎたら少しだけ速める（1.2 倍まで）。それでも入らなければ知らせる
            k = min(1.2, d / limit)
            fast = wav.replace('.wav', '_f.wav')
            _run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-filter:a', f'atempo={k:.3f}', fast])
            wav, d = fast, duration(fast)
            if d > limit + 0.05:
                print(f"注意: ナレーション {l['id']} が {d - limit:.1f} 秒はみ出す。台本を短くすること")
        out.append((at, wav, d))
    return out


# ---- 効果音（合成） ----
SFX = {
    # 名前: ffmpeg の音源と加工
    'boom':   ("aevalsrc='0.9*sin(2*PI*(50+40*exp(-6*t))*t)*exp(-2.2*t)+0.25*(random(0)-0.5)*exp(-9*t)':d=2.2", 'lowpass=f=900,aecho=0.6:0.5:80|160:0.3|0.2'),
    'whoosh': ("anoisesrc=d=1.1:c=pink:a=0.6", "highpass=f=300,lowpass=f=3500,afade=t=in:d=0.55:curve=exp,afade=t=out:st=0.55:d=0.55"),
    'tick':   ("aevalsrc='0.5*sin(2*PI*1800*t)*exp(-90*t)':d=0.08", 'highpass=f=600'),
    'key':    ("anoisesrc=d=0.03:c=white:a=0.35", 'highpass=f=2500,afade=t=out:d=0.03'),
    'blip':   ("aevalsrc='0.35*sin(2*PI*1320*t)*exp(-30*t)':d=0.15", 'aecho=0.5:0.4:60:0.2'),
    'fail':   ("aevalsrc='0.35*(sgn(sin(2*PI*196*t))*0.6+sin(2*PI*185*t))*if(lt(mod(t,0.32),0.24),1,0)':d=0.66", 'lowpass=f=1800,afade=t=out:st=0.5:d=0.16'),
    'alarm':  ("aevalsrc='0.4*sin(2*PI*if(lt(mod(t,0.3),0.15),880,660)*t)*if(lt(mod(t,0.3),0.13),1,0)':d=0.9", 'aecho=0.6:0.4:90:0.25'),
    'pass':   ("aevalsrc='0.3*(sin(2*PI*1046.5*t)*exp(-4*t)+if(gt(t,0.09),sin(2*PI*1318.5*(t-0.09))*exp(-4*(t-0.09)),0)+if(gt(t,0.18),sin(2*PI*1568*(t-0.18))*exp(-3*(t-0.18)),0))':d=1.4", 'aecho=0.7:0.5:120|200:0.3|0.2'),
    'ship':   ("aevalsrc='0.28*(sin(2*PI*523.25*t)+sin(2*PI*783.99*t)*0.8+sin(2*PI*1046.5*t)*0.6+sin(2*PI*2093*t)*0.25)*exp(-1.6*t)*(1-exp(-60*t))':d=2.6", 'aecho=0.8:0.6:150|300:0.35|0.25'),
}


def sfx_files(tmp):
    d0 = os.path.join(tmp, 'sfx')
    os.makedirs(d0, exist_ok=True)
    out = {}
    for name, (src, fx) in SFX.items():
        p = os.path.join(d0, f'{name}.wav')
        user = _user_file('sfx', name)
        if user:
            _run(['ffmpeg', '-y', '-loglevel', 'error', '-i', user, '-ar', str(SR), '-ac', '2', p])
        else:
            _run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-af', f'{fx},aformat=sample_rates={SR}:channel_layouts=stereo', p])
        out[name] = p
    return out


# ---- 音楽（合成） ----
# 雰囲気ごとの和音（Hz）と、低音を刻むかどうか
MOODS = {
    'calm':    ([130.81, 196.00, 246.94, 293.66, 329.63], 65.41, False),   # Cmaj9
    'factory': ([174.61, 220.00, 261.63, 329.63, 392.00], 87.31, False),   # Fmaj7
    'tension': ([146.83, 174.61, 220.00, 261.63], 73.42, True),            # Dm7、低音が脈打つ
    'build':   ([116.54, 174.61, 233.08, 293.66], 58.27, True),            # B♭
    'resolve': ([130.81, 164.81, 196.00, 261.63, 329.63, 392.00], 65.41, False),  # C
    'end':     ([130.81, 196.00, 246.94, 329.63], 65.41, False),           # Cmaj7
}


def music(tmp, sections, total):
    """sections = [(開始, 終わり, 雰囲気)]。曲が置いてあればそれを、無ければ合成した伴奏を返す"""
    user = _user_file('', 'music')
    p = os.path.join(tmp, 'music.wav')
    if user:
        _run(['ffmpeg', '-y', '-loglevel', 'error', '-i', user, '-t', str(total), '-af',
              f'volume=0.32,afade=t=in:d=0.8,afade=t=out:st={total - 2.5}:d=2.5,aformat=sample_rates={SR}:channel_layouts=stereo', p])
        return p
    xf = 1.2  # 場面の切り替わりで和音を重ねる秒数
    terms = []
    for a, b, mood in sections:
        notes, bass, pulse = MOODS[mood]
        env = f'clip((t-{a - xf / 2})/{xf},0,1)*clip(({b + xf / 2}-t)/{xf},0,1)'
        pad = '+'.join(f'sin(2*PI*{f}*t)+sin(2*PI*{f * 1.004:.3f}*t+1)' for f in notes)
        pad = f'({pad})*{0.5 / len(notes):.4f}*(0.85+0.15*sin(2*PI*0.25*t))'
        lo = f'sin(2*PI*{bass}*t)*' + ('pow(0.5+0.5*cos(2*PI*2*t),3)*0.55' if pulse else '0.25')
        terms.append(f'{env}*({pad}+{lo})')
    expr = '+'.join(terms)
    raw = os.path.join(tmp, 'music_raw.wav')
    _run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', f"aevalsrc='{expr}':s=22050:d={total}", raw])
    _run(['ffmpeg', '-y', '-loglevel', 'error', '-i', raw, '-af',
          f'lowpass=f=2200,aecho=0.8:0.7:180|330:0.35|0.25,volume=0.5,afade=t=in:d=1.5,afade=t=out:st={total - 3}:d=3,'
          f'aformat=sample_rates={SR}:channel_layouts=stereo', p])
    return p


# ---- 重ねる ----
def mix(video, total, music_wav, voice, fx, out):
    """voice = [(開始, wav, 長さ)]、fx = [(開始, wav, 音量)]。ナレーションの間は音楽を下げる"""
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-i', video, '-i', music_wav]
    for _, w, _ in voice:
        cmd += ['-i', w]
    for _, w, _ in fx:
        cmd += ['-i', w]
    fc, k = [], 2
    vlabels = []
    for at, _, _ in voice:
        ms = int(at * 1000)
        fc.append(f'[{k}:a]adelay={ms}|{ms},volume=1.6[n{k}]')
        vlabels.append(f'[n{k}]')
        k += 1
    flabels = []
    for at, _, g in fx:
        ms = int(at * 1000)
        fc.append(f'[{k}:a]adelay={ms}|{ms},volume={g}[f{k}]')
        flabels.append(f'[f{k}]')
        k += 1
    if vlabels:
        fc.append(f"{''.join(vlabels)}amix=inputs={len(vlabels)}:normalize=0,apad=whole_dur={total}[vo]")
        fc.append('[vo]asplit=2[vo1][vo2]')
        fc.append('[1:a][vo2]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=500[md]')
    else:  # ナレーションなし: 無音を置いて同じ形にする
        fc.append(f'anullsrc=r={SR}:cl=stereo,atrim=0:{total}[vo1]')
        fc.append('[1:a]anull[md]')
    fc.append(f"{''.join(flabels)}amix=inputs={len(flabels)}:normalize=0[fx]")
    fc.append(f'[md][vo1][fx]amix=inputs=3:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,atrim=0:{total}[a]')
    cmd += ['-filter_complex', ';'.join(fc), '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
            '-ar', str(SR), '-shortest', out]
    _run(cmd)
