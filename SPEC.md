# KŪRO SPEC — Shibuya Sky Network

A hypothetical three-layer network (60 / 100 / 140 m) above mapped carriageways in Shibuya carries flights between aerial attachment points.
The candidate network comes from `app/public/airspace-expanded/`; this file sets the timetable scenario, additional obstacle exclusions, and prototype separation thresholds.
The available geometry checks are described in [the route evidence](docs/evidence/ROUTE_DECISIONS.md). They do not establish permission or real-flight safety.

Only the `yaml kuro` block is parsed. Coordinates are metres from the Shibuya reference point (x east, z north); building positions below are hypothetical. Heights use a flat model datum, not verified AGL. Numerical values are design assumptions; see [operating assumptions](docs/evidence/OPERATING_ASSUMPTIONS.md). Original Japanese proper names are retained as data identifiers.

```yaml kuro
layers:
  low: 60          # Preferred eastbound cruise layer; not enforced direction separation
  access: 100      # Aerial attachment layer, also used by short journeys
  high: 140        # Preferred westbound layer; does not prove compliance with the 150 m AGL threshold
safety:
  min_separation_m: 50       # Prototype horizontal threshold
  min_vertical_m: 30         # A near miss requires BOTH separation thresholds to be violated
  building_clearance_m: 30
  cruise_speed_mps: 15
buildings:
  - { name: 渋谷スクランブルスクエア, pos: [150, 50],    size: [80, 80], height: 230 }
  - { name: 渋谷ヒカリエ,             pos: [300, 150],   size: [70, 60], height: 183 }
  - { name: セルリアンタワー,         pos: [-300, -150], size: [60, 60], height: 184 }
no_fly:
  - { name: 明治神宮・代々木公園, center: [-300, 2200], radius_m: 600 }
service:
  headway_s: 120             # Repair reference; an override switches the OD planner to reservation mode
chaos:
  seed: 42
  # rush_hour_drones: 50     # Uncomment to request additional synthetic rush demand
  # wind_mps: 8              # Prototype: slow above 5 m/s; suspend above 10 m/s
```
