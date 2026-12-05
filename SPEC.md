# KURO SPEC — Shibuya Sky Network

渋谷ハブに、A社の急行幹線とB社の地域線を相互直通させる。
スクランブルスクエア（230m）はどのレイヤーより高いので必ず迂回すること。

人間が触るのはこのファイルだけ。機械が読むのは下の `yaml kuro` ブロックだけで、ほかは自由に書いてよい。
座標は渋谷駅を原点とするメートル（x = 東、z = 北）。駅とビルの位置は仮の値。

```yaml kuro
layers:
  express: 100     # 幹線急行
  express_high: 140 # 幹線急行（2本目）。渋谷の出入りで G と立体交差させる。150m 以上は航空法の許可が要るので超えない
  local: 60        # 地域各停
  last_mile: 50    # これ以下は駅での昇降だけ
safety:
  min_separation_m: 50       # 水平
  min_vertical_m: 30         # 垂直。水平と垂直の両方を下回ったら near_miss
  building_clearance_m: 30
  block_size_m: 200          # 閉塞区間 1ブロック1機
  cruise_speed_mps: 15
  station_zone_m: 150        # 駅構内。ここは駅の閉塞で管理するので near_miss の対象外
stations:
  SBY: { name: 渋谷,        pos: [0, 0],        roof_m: 60 }
  OMS: { name: 表参道,      pos: [1000, 700],   roof_m: 40 }
  AOI: { name: 青山一丁目,  pos: [2200, 1300],  roof_m: 50 }
  MJN: { name: 明治神宮前,  pos: [400, 1300],   roof_m: 35 }
  SJK: { name: 新宿三丁目,  pos: [900, 3300],   roof_m: 70 }
  DKY: { name: 代官山,      pos: [-400, -900],  roof_m: 25 }
  NKM: { name: 中目黒,      pos: [-600, -1900], roof_m: 30 }
  EBS: { name: 恵比寿,      pos: [900, -1100],  roof_m: 45 }
lines:
  G: { name: Ginza Skyline,      color: "#FF9500", operator: A, layer: express, stations: [SBY, OMS, AOI] }
  F: { name: Fukutoshin Skyline, color: "#9C5E31", operator: A, layer: express_high, stations: [SBY, MJN, SJK] }
  T: { name: Toyoko Local,       color: "#DA0442", operator: B, layer: local,   stations: [SBY, DKY, NKM] }
  H: { name: Hibiya Local,       color: "#B5B5AC", operator: B, layer: local,   stations: [SBY, EBS] }
through_service:
  - { from: G, to: T, hub: SBY }   # A社の荷物をB社へ直通
buildings:
  - { name: 渋谷スクランブルスクエア, pos: [150, 50],    size: [80, 80], height: 230 }
  - { name: 渋谷ヒカリエ,             pos: [300, 150],   size: [70, 60], height: 183 }
  - { name: セルリアンタワー,         pos: [-300, -150], size: [60, 60], height: 184 }
no_fly:
  - { name: 明治神宮・代々木公園, center: [-300, 2200], radius_m: 600 }
service:
  headway_s: 120             # 各路線 2分間隔
  trips_per_track: 4         # 平常時、1方向あたりの便数
chaos:
  seed: 42
  gust: { speed_var: 0.3 }   # 突風で巡航速度が ±30% ぶれる
  # rush_hour_drones: 50     # ← デモでこの行の # を外す
  # failure: { drone: D-07, at_s: 300, hold_s: 120 }   # TODO 機体停止と運転整理（未実装）
```
