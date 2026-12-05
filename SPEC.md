# KURO SPEC — Shibuya Sky Network

渋谷の車道上空に固定した3層の空路（60m / 100m / 140m）に、発着点から発着点へ飛ぶ機体を流す。
空路そのものは `app/public/airspace-expanded/` の検証済みデータで、このファイルでは変えない。
このファイルで決めるのは、安全の基準・避けるビルと区域・ダイヤの条件（混み具合・風・日没）だけ。

人間が触るのはこのファイルだけ。機械が読むのは下の `yaml kuro` ブロックだけで、ほかは自由に書いてよい。
座標は渋谷駅を原点とするメートル（x = 東、z = 北）。ビルの位置は仮の値。

```yaml kuro
layers:
  low: 60          # 東へ向かう便が巡航する層
  access: 100      # 発着点のある層。短い便はここだけを飛ぶ
  high: 140        # 西へ向かう便が巡航する層。150m 以上は航空法の許可が要るので超えない
safety:
  min_separation_m: 50       # 水平
  min_vertical_m: 30         # 垂直。水平と垂直の両方を下回ったら near_miss
  building_clearance_m: 30
  cruise_speed_mps: 15
buildings:
  - { name: 渋谷スクランブルスクエア, pos: [150, 50],    size: [80, 80], height: 230 }
  - { name: 渋谷ヒカリエ,             pos: [300, 150],   size: [70, 60], height: 183 }
  - { name: セルリアンタワー,         pos: [-300, -150], size: [60, 60], height: 184 }
no_fly:
  - { name: 明治神宮・代々木公園, center: [-300, 2200], radius_m: 600 }
service:
  headway_s: 120             # 修復の基準。FAIL したら工場がこの値を延ばして overrides.json に書き、予約方式に切り替える
chaos:
  seed: 42
  # rush_hour_drones: 50     # ← デモでこの行の # を外す
  # wind_mps: 8              # 風速。5 を超えると減速、10 を超えると全便運休
```
