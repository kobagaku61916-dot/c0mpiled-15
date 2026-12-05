# Expanded Shibuya source-data study

This candidate-evaluation dataset reprocesses previously unused parts of the existing PLATEAU archive. Coordinates use the Shibuya reference point (latitude 35.658, longitude 139.7016): x east from -4,800 to 2,500 m, z north from -2,900 to 4,600 m. The 25 m screening grid has 292 x 300 = 87,600 cells over a **54.75 km2 study rectangle**, not Shibuya's administrative area.

The input is `13113_shibuya-ku_pref_2025_citygml_1_op.zip`. The dataset contains 89,170 buildings and 5,709 road polygons. Processing covered 295,095 land-use elements; 13 unclassified cells are not treated as candidates. Exclusions take precedence where cells overlap known buildings or reference zones. No additional municipality archive was acquired.

All required GSI reference-zone tiles for this area were fetched on 2026-12-05, yielding 37 polygons for 19 facilities. URLs, retrieval times and hashes are in [official-zones.provenance.json](official-zones.provenance.json); overall input hashes and bounds are in [expanded-region.json](expanded-region.json). The temporary-zone layer was unavailable (HTTP 404), which does **not** establish that no temporary restriction exists.

The [evidence index](../../../docs/evidence/README.md), [route decisions](../../../docs/evidence/ROUTE_DECISIONS.md) and [expansion experiment](../../../docs/evidence/EXPANSION_FEASIBILITY.md) distinguish external evidence, calculations, design assumptions and unresolved questions. The experiment does not change the released route dataset below.

To regenerate the base inputs from the repository root, use Python's standard library, Node.js, the original archive and network access:

```powershell
python app/scripts/airspace_expand.py ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
```

Output goes to this `airspace-expanded` directory; the original `airspace` directory is unchanged. The recorded base-data processing run took 196.2 seconds, an observation rather than a performance guarantee. Subsequent port/route generation requires Python with numpy, scipy, shapely and PyYAML. Use this directory for `--input-dir` and `--output-dir`, and its `expanded-region.json` for `--region`. Port metadata records the actual requested count, spacing and selection settings. Keep existing ports for route regeneration: fresh port selection currently needs legacy SPEC station labels, which the station-free OD SPEC does not supply.

This does not prove real flight feasibility. Buildings use the first LOD0 outline, `measuredHeight` and an assumed flat ground datum. DEM, actual AGL, elevated-road relationships, wires, trees, landing sites/connectors, permissions, weather, people and temporary restrictions remain unverified. Official reference zones need comparison against legal notices. A road-airspace attachment and a proposed landing site are different objects.

Sources: [PLATEAU official open data](https://www.mlit.go.jp/plateau/open-data/) and [GSI layer definitions](https://maps.gsi.go.jp/layers_txt/layers7.txt). Extracted counts, mesh dimensions and processing times are calculations or observations from this processing run.

## Current route datasets

The 120 proposed port IDs and road attachments are preserved. Of 7,140 unordered pairs, 4,971 have successful primary candidates and 2,169 are disconnected. Selection uses building-use and size proxies, not observed parcel demand or site-use agreements. [road-ports-compatibility.json](road-ports-compatibility.json) records compatibility with the original 40 candidates; [road-ports.json](road-ports.json) records selection settings.

| Purpose | File |
|---|---|
| Primary routes | [road-routes.json](road-routes.json) / [road-routes.geojson](road-routes.geojson) |
| Fixed-level candidates at 60 / 100 / 140 m | [road-route-altitudes.json](road-route-altitudes.json) |
| Sloped transitions to 60 / 140 m cruise levels | [road-route-ramps.json](road-route-ramps.json) |
| Provisional building-site to road-attachment links | [road-site-connectors.json](road-site-connectors.json) / [method and limits](road-site-connectors-method.md) |
| All-primary comparison against `39e9442` | [road-smoothing-comparison.json](road-smoothing-comparison.json) |
| Offline display including screening mesh | [kuro-claude-artifact.html](kuro-claude-artifact.html) |

JSON coordinates are `[x, y, z]`: east, assumed altitude, north, in metres. Three.js uses `(x, y, -z)`. Select `status: success`; resolve fixed-level `geometry_ref` fields against the accompanying primary dataset. GeoJSON uses longitude/latitude and a separate altitude array. IDs, endpoints, request direction and failed requests are retained. A one-direction candidate does not imply a reverse-flight approval.

## Removing grid zigzags

After searching the 5 m grid, the generator replaces sections with continuously checked visible straight segments. Retained corners cannot become sharper than their original angle, preventing a shortcut from introducing a reversal. Where space permits, tangent circular fillets of radius 10 m connect the segments. This radius is a **design assumption**, not a certified Matrice 400 value.

For short segments or narrow roads, the radius is not reduced to force a fit; the corner remains. Arcs are exported as polylines with maximum 5-degree and 2 m arc-length subdivisions. The envelope covering the arc/chord difference and coordinate-rounding error must remain inside the 2 m inset carriageway and avoid reference zones and relevant buildings. Every exported segment is rechecked. Endpoints and existing vertical transitions are preserved.

`validation.smoothing_metrics` records vertices before/after shortcuts, rounded corners and retained corners. Arc sampling can add vertices, so vertex count alone does not measure improvement. Across 4,971 primary routes, horizontal turns exceeding 15 degrees fell from 270,232 to 9,342, a 96.5% reduction. There are no turns exceeding 90 degrees after allowing 0.0001 degree of numerical error. P01->P03 went from 62 turns exceeding 15 degrees to zero. Input hashes and comparison checks are in [road-smoothing-comparison.json](road-smoothing-comparison.json).

A 10 m turn radius is not guaranteed everywhere. Retained corners require separate speed, stopping and turning decisions. Acceleration, wind, energy and actual aircraft performance remain unvalidated.

## Fixed levels and sloped transitions

Fixed-level candidates receive the same shortcut/fillet processing. Attachment XY coordinates remain fixed; candidate heights must be above the hypothetical roof height+5 m. For each level, `summary.by_altitude` records all 7,140 request outcomes, additional geometries and primary references.

Ramp candidates preserve the updated fixed-level route's horizontal shape and add a height profile. A 100->140->100 m profile requires at least 800 m of road-following horizontal distance under the assumed 10% grade. Shortening the path can therefore make a previously possible ramp infeasible. Insufficient distance is not replaced with vertical segments or artificial detours. [road-route-ramps.json](road-route-ramps.json) retains outcomes and reasons for all 14,280 requests.

Building checks conservatively use each segment's minimum height against building height+5 m. The three [prototype examples](road-route-ramps-prototype.json) are generated from the same updated dataset. The P01->P03 140 m candidate demonstrates a 100->140->100 m climb/cruise/descent profile.

Regeneration produced 4,127 successful ramp candidates: 1,985 at 60 m cruise and 2,142 at 140 m cruise. This is 321 fewer than before because shortcuts removed horizontal distance needed by the 10% grade assumption. Failures retain 5,414 insufficient-distance cases and 4,739 unavailable fixed-level candidates. The fixed-level total remains 14,506.

## Audits and scheduler handoff

[road-routes-validation.json](road-routes-validation.json), [road-route-altitudes-validation.json](road-route-altitudes-validation.json) and [road-route-ramps-validation.json](road-route-ramps-validation.json) check all segments of successful candidates. Fixed levels and ramps also have `*-independent-validation.json` reports from implementations that do not import the generators. These implementations still use the same source maps. Use files whose input hashes match the reports.

Hashes refer to actual file bytes. `.gitattributes` disables automatic newline conversion for JSON/GeoJSON in this directory and `../network.json`, preserving correspondence between checked-out data and audit records. Some historical port/zone diffs only preserve those newline bytes.

The current `engine/od/roads.mjs` imports primary, fixed-level and ramp candidates into a timetable graph. It rounds coordinates to 1 cm and can join edges from different candidates. This folder's geometry audits and turn comparisons concern original candidates; they do not guarantee containment or turning performance of assembled OD trajectories. Run `npm run build` and the schedule checks for the version being consumed.

For this recorded baseline, `npm run build` with empty `engine/overrides.json` produces two initial near-miss detections. The existing `npm run demo` repair switches to reservation mode (`headway_s: 180`); its second iteration records zero physics violations and SHIP. The visual AI gate is SKIP without an API key. The accompanying `../network.json` is that repaired snapshot; use `npm run demo` to reproduce the repair workflow. This geometry update did not change engine or SPEC source. Results and hashes are in [road-smoothing-integration.json](road-smoothing-integration.json). A sampled PASS or SHIP is not an operational safety certificate.

The current station-free OD SPEC generates no legacy G/F/T/H requests. One synthetic road-internal demonstration is separate from the 4,971 port pairs. The existing `../videos/shibuya-road-routes.mp4` predates smoothing. Use the viewer or accompanying HTML for the updated geometry.

## Regeneration

Use Python with numpy, scipy, shapely 2+ and PyYAML, from the repository root, in this order. Existing ports need not be reselected. These commands rewrite this dataset, so run them in an experiment checkout while another team member is using the released data. The original `airspace` dataset is not changed.

```powershell
python -m unittest discover -s app/scripts -p '*_test.py'
python app/scripts/road_routes.py --input-dir app/public/airspace-expanded --region app/public/airspace-expanded/expanded-region.json --output-dir app/public/airspace-expanded --ports app/public/airspace-expanded/road-ports.json
python app/scripts/road_altitudes.py --data-dir app/public/airspace-expanded
python app/scripts/road_ramps.py --data-dir app/public/airspace-expanded
python app/scripts/road_ramps.py --data-dir app/public/airspace-expanded --prototype
python app/scripts/validate_road_routes.py --data-dir app/public/airspace-expanded --building-path app/public/airspace-expanded/plateau_buildings.json
python app/scripts/validate_road_altitudes.py --data-dir app/public/airspace-expanded
python app/scripts/validate_altitude_candidates.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded
python app/scripts/validate_ramps_independent.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded --prototype
node app/scripts/build_claude_artifact.mjs --data-dir app/public/airspace-expanded
```

After `npm run dev`, open `http://localhost:5173/?net=roads&airspaceData=expanded`. This is a candidate-model viewer, not proof of actual terrain clearance, AGL, wire avoidance, permissions, landing connectivity or simultaneous operational capacity.
