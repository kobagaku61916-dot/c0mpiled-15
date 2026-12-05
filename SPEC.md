# KURO SPEC — Shibuya Sky Network

渋谷ハブに、A社の急行幹線とB社の地域線を相互直通させる。
スクランブルスクエア（230m）はどのレイヤーより高いので必ず迂回すること。

人間が触るのはこのファイルだけ。機械が読むのは下の `yaml kuro` ブロックだけで、ほかは自由に書いてよい。
座標は渋谷駅（35.6580, 139.7016）を原点とするメートル（x = 東、z = 北）。駅の位置は実在の駅の緯度経度から変換し、ビルは PLATEAU 2025（国土交通省 3D都市モデル）の実測。

```yaml kuro
layers:
  express: 110     # 幹線急行
  express_high: 145 # 幹線急行（2本目）。渋谷の出入りで G と立体交差させる。150m 以上は航空法の許可が要るので超えない
  local: 75        # 地域各停。実在のビル（PLATEAU）に余裕高 30m を取ると 60m では渋谷の南を抜けられない。どの層も 35m 離す
  last_mile: 50    # これ以下は駅での昇降だけ
safety:
  min_separation_m: 50       # 水平
  min_vertical_m: 30         # 垂直。水平と垂直の両方を下回ったら near_miss
  building_clearance_m: 30
  block_size_m: 200          # 閉塞区間 1ブロック1機
  cruise_speed_mps: 15
  station_zone_m: 150        # 駅構内。ここは駅の閉塞で管理するので near_miss の対象外
stations:   # 実在の駅の緯度経度から、渋谷駅（35.6580, 139.7016）原点のメートルに変換。pos は駅近くで垂直に昇降できる低い屋上（PLATEAU で確認）
  SBY: { name: 渋谷,        pos: [-50, 10],     roof_m: 5 }
  OMS: { name: 表参道,      pos: [968, 799],    roof_m: 5 }
  AOI: { name: 青山一丁目,  pos: [2021, 1639],  roof_m: 5 }
  MJN: { name: 明治神宮前,  pos: [317, 1198],   roof_m: 32 }
  SJK: { name: 新宿三丁目,  pos: [289, 3650],   roof_m: 5 }
  DKY: { name: 代官山,      pos: [145, -1087],  roof_m: 15 }
  NKM: { name: 中目黒,      pos: [-267, -1534], roof_m: 19 }
  EBS: { name: 恵比寿,      pos: [825, -1197],  roof_m: 17 }
lines:
  G: { name: Ginza Skyline,      color: "#FF9500", operator: A, layer: express, stations: [SBY, OMS, AOI] }
  F: { name: Fukutoshin Skyline, color: "#9C5E31", operator: A, layer: express_high, stations: [SBY, MJN, SJK] }
  T: { name: Toyoko Local,       color: "#DA0442", operator: B, layer: local,   stations: [SBY, DKY, NKM] }
  H: { name: Hibiya Local,       color: "#B5B5AC", operator: B, layer: local,   stations: [SBY, EBS] }
through_service:
  - { from: G, to: T, hub: SBY }   # A社の荷物をB社へ直通
buildings:   # 目印の3棟（位置は PLATEAU の実測）。ビル判定の正本は app/public/plateau_buildings.json（PLATEAU 2025 渋谷区 36,707棟）
  - { name: 渋谷スクランブルスクエア, pos: [58, 43],     size: [80, 83], height: 230 }
  - { name: 渋谷ヒカリエ,             pos: [187, 120],   size: [131, 93], height: 183 }
  - { name: セルリアンタワー,         pos: [-183, -175], size: [62, 66], height: 184 }
no_fly:
  - { name: 明治神宮・代々木公園, center: [-416, 1775], radius_m: 650 }
service:
  headway_s: 120             # 各路線 2分間隔
  trips_per_track: 4         # 平常時、1方向あたりの便数
chaos:
  seed: 42
  gust: { speed_var: 0.3 }   # 突風で巡航速度が ±30% ぶれる
  # rush_hour_drones: 50     # ← デモでこの行の # を外す
  # failure: { drone: D-07, at_s: 300, hold_s: 120 }   # TODO 機体停止と運転整理（未実装）
```
