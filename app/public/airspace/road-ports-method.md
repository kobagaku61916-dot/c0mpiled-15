# Demand-proxy port candidates: original 40-site study

This document describes the original study in `app/public/airspace/`. The latest 120-site study is documented in [airspace-expanded](../airspace-expanded/README.md). Candidates prioritize buildings near reachable road geometry using demand proxies. They are not ports with measured deliveries or signed usage agreements.

## Evidence and assumptions

PLATEAU `bldg:usage` describes a building's principal use ([MLIT usage attribute](https://www.mlit.go.jp/plateaudocument02/tocC/tocC_03/tocC_03_02/tocC_03_02_02/)). The source archive's `Building_usage.xml` and each building's codeSpace were checked before extracting residential, apartment, office, commercial, accommodation, and transport/storage uses.

MLIT discusses parcel lockers at stations and other receiving options, including convenience stores ([redelivery reduction](https://www.mlit.go.jp/seisakutokatsu/freight/re_delivery_reduce.html)). This supports investigating collection locations; it does not prove drone demand at the proposed sites. Passenger counts are not inputs. The historical station locations in SPEC were used only for area labels.

**Design assumption:** Building footprint area × above-ground floors is a size proxy. Missing floors, sentinel values such as 9999, nonpositive counts, counts above 200, and counts above `height/2 m + 2` are rejected; the fallback is `height/3.5 m`. Measured height is the distance from a building's lowest ground point to its highest point, not rooftop elevation ([MLIT measured-height definition](https://www.mlit.go.jp/plateaudocument02/tocC/tocC_03/tocC_03_02/tocC_03_02_03/)). The proxy is neither surveyed gross floor area nor a validated household/employee estimate.

**Design assumptions:** Cap each building's area proxy at 100,000 m², apply the usage weight, and sum within 300 m. Weights are 1.2 for commercial, mixed commercial, and transport/storage; 1.1 for apartment buildings with shops; 1.0 for offices, apartments, and houses with shops; 0.7 for houses and houses with workshops; 0.6 for accommodation; and 0.3 for government, education, and welfare. These are adjustable planning choices, not market-calibrated coefficients.

**Design assumptions:** Select sequentially using 70% demand-score percentile and 30% geographic dispersion. Allocate up to 24 points to the largest eligible connected component, with at least 80 m between attachments, to support comparison of many routes. Distribute the remaining points across components with at least 180 m spacing. These are not simply the 40 highest-demand locations; connectivity affects selection, and requests between components may fail.

## Separate the building site from the road attachment

- `site_position`: a provisional point inside the target building's footprint, using its model height. Roof geometry, a landing surface, owner consent, structural capacity, fire requirements, and noise conditions remain unverified.
- `route_attach_position` / `position`: a route connection point above the road. This is not a proposed landing pad in the carriageway.
- Both use `[east m, model height m, north m]` relative to Shibuya. Heights are not surveyed AGL or sea-level elevations.
- `connector_distance_m`: horizontal building-to-road distance. `connector_verified:false` records that no final building-access route has been generated.

**Calculated filtering:** Check both points against the distributed official reference zones and choose attachments from valid road-grid nodes. Exclude known elevated-road and bridge areas from attachment candidates. Building candidates must be at least 6 m but less than 135 m tall and have at least 50 m² footprint area. Attach within 150 m and choose a study layer above the provisional roof height. The area threshold does not verify a landing surface. These filters do not prove end-to-end operations.

## Regeneration

From the repository root, use Python with `numpy scipy shapely>=2 PyYAML`:

```powershell
& .\.venv-airspace\Scripts\python.exe app/scripts/road_ports.py --count 40 --archive ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
```

`road-ports.json` records candidates, numerical proxies, input hashes, and selection settings. GeoJSON contains separate site and attachment Points; model height stays in properties rather than being mislabeled as WGS84 altitude. Provenance includes usage-code hashes and source GML CRCs. Missing data, updated buildings, actual demand, ownership, weather, temporary/emergency airspace restrictions, and final access remain to be checked. Current scripts or inputs may produce a different snapshot; retain hashes when comparing results.
