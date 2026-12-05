# Shibuya candidate airspace mesh: original study

This folder preserves the **original 40-port study**, not the latest expanded dataset. See [airspace-expanded](../airspace-expanded/README.md) for the 120-port study and smoothed routes. This mesh separates reference restricted areas, modeled obstacles, and reasons for additional review. It does not establish approved airspace or actual flight safety.

## View

Run `npm run dev` and open `http://localhost:5173/?airspace=1&cam=top&airspaceData=original`. The airspace-mesh control also enables the overlay.

- **Conditional candidates:** Include urban land use while excluding intersections with distributed official reference zones and modeled building solids. Approximate facility circles and insufficient planning clearance remain review items.
- **Conservative land-use comparison:** Restrict candidates to transport/storage land and water. Compare a height-to-distance 1:1 assumption and hypothetical fall distances at wind speeds of 0/5/10 m/s.

Switch among 60/100/140 m or all layers. Heights are model values without terrain correction.

## Conditional classes

| Code | Meaning | Further check |
|---|---|---|
| 0 | Missing data | Additional land-use or other input data |
| 1 | Intersects an official reference restricted zone | Gazette boundary, effective dates, exceptions; excluded in this plan |
| 2 | Intersects a modeled building solid | Route/height change and building/terrain verification |
| 3 | Additional review | Unverified facility circle or insufficient model clearance |
| 4 | Conditional candidate, including urban areas | Flight category, permissions, third-party risk |
| 5 | Candidate for investigating ground access control | Land-use buffer alone does not establish actual access control |

Reason bits retain all overlapping reasons. Class 4 does not validate aircraft dimensions, navigation error, terrain, third parties, weather, or individual permissions.

Compared with the initial conservative model, urban land use is not automatically excluded. A building-solid collision is distinguished from insufficient 30 m horizontal/vertical planning clearance; the latter is not a universal statutory prohibition. Approximate facility circles are replaced by available official polygons. Official reference boundaries still require checking against current gazette maps. Acquisition status is recorded in provenance and the manifest. The old result of zero buffer-passing cells was a result of that restrictive land-use model, not proof that all urban routes are impossible.

## Original mesh results

The extent is 3.65 × 6.45 km: `146×258=37,668` cells, 23.5425 km² (calculated). It does not claim complete administrative coverage.

| Model height | Class 4 candidate area | Share of all cells |
|---|---:|---:|
| 60 m | 6.40375 km² | 27.20% |
| 100 m | 10.218125 km² | 43.40% |
| 140 m | 10.670625 km² | 45.32% |

These are model calculations, excluding class 3. They are neither approved areas nor the area of a connected flyable route.

The zone test checks entire cells: even partial intersection excludes a 25 m cell. Buildings use footprint and height; no aircraft/navigation-error envelope has been established. DEM, building-base elevation, power lines, and trees are absent. Airport surfaces, emergency and temporary restrictions, DID, third-party distribution, landing sites, communications, certification, and permissions need separate verification. Live rain, lightning, sunset, and measured wind are not connected to this mesh. More candidate cells do not relax weather limits.

The conservative comparison uses `s=(15+w)*sqrt(2h/9.80665)` (model assumption), not a manufacturer-certified failure distribution or operating limit. See [sources](sources.md) and [manifest](manifest.json) for provenance and structure.

## Regenerate and inspect

```sh
node app/scripts/airspace_mesh.mjs
node --test app/scripts/airspace_mesh.test.mjs
node app/scripts/airspace_smoke.mjs
```

The browser smoke check requires the viewer on localhost:5173 and installed Chrome. Land use comes from `../plateau_out/luse_grid.json`, falling back to this folder's manifest and `luse.bin`; override with `--grid PATH`. Buildings come from `app/public/plateau_buildings.json`.

GeoJSON uses WGS84 longitude/latitude. Adjacent horizontal cells with matching class/reasons are grouped into polygons. Binary rows run south to north, with cells west to east; class values use one byte/cell and reasons use little-endian Uint16. See the manifest for filenames. `flight_authorized:false` means this output grants no permission, not that approval can never be obtained.

## Original road-overhead route snapshot

`roads.geojson` contains 5,709 PLATEAU LOD2 carriageway/intersection polygons. Sidewalks, underpasses, and tunnels are excluded. Elevated roads and bridges carry `vertical_structure_unverified`. Missing LOD2 coverage is not evidence that a road does not exist. LOD2 road Z=0 is a representation convention, not a measured elevation.

The planner searches a 5 m horizontal grid at model heights of 60/100/140 m. Historical station requests used 3D A*; many port pairs share Dijkstra searches by origin on the same graph. Model margins are 2 m inside roads, 2 m horizontally from official reference zones/buildings, and 5 m above buildings. Full segments are checked rather than jumping gaps between roads. These are design assumptions, not aircraft certification limits.

The original **40 candidates** generated **780 pair requests: 286 successful routes and 494 disconnected requests**. There were 24 sites in the main component, five in another, and 11 elsewhere. These counts describe connections between road attachment points, not commercial routes or completed building-to-building delivery access.

`site_position` is a provisional building point and `route_attach_position` is above a road. The [provisional connector screen](road-site-connectors.json) finds direct model-clear geometry for 38 of 40 sites; see the [method and limits](../airspace-expanded/road-site-connectors-method.md). Final access is unverified (`connector_verified:false`), as are roof shape, ownership, load capacity, and landing safety.

In the **historical station-based SPEC snapshot**, none of seven station requests succeeded at a 5 m grid. One **2,522.351 m** demonstration connected selected points on a connected road component. It did not satisfy a station request or verify station access. Failures are conditional on the data/model, not proofs of real-world impossibility. The current OD-only SPEC no longer produces those station requests.

Historical diagnostics in `road-routes-diagnostics.json` placed Omotesando and Aoyama-itchome in reference zones; Meiji-jingumae and Daikanyama were over 150 m from recorded roads; Shibuya–Ebisu belonged to separate components. A 2.5 m grid still yielded zero station successes. Diagnostic gap bridging from 1 mm to 1 m did not connect Shibuya–Ebisu; those artificial bridges were not inserted into the route graph.

The stored original `road-routes-validation.json` documents an independent Shapely audit against roads, zones, and buildings, without calling the generation validator: all 286 passed its geometric checks. Its road-edge margin check uses a documented 1 mm numerical tolerance. `road-ports-validation.json` independently checks the 40 attachment locations, model margins, zone exclusion, and building attribute filters. Neither verifies demand or final building access. Terrain, base elevations, bridges, wires, trees, aircraft performance, turn radius, traffic, third parties, weather, and temporary restrictions remain unverified. Excluding bridges from attachments does not exclude every route passing their 2D footprints. Audit PASS does not mean flight authorization.

### Python setup and regeneration

Python 3 with `numpy`, `scipy`, `shapely>=2`, and `PyYAML` is needed. Road extraction and zone downloads alone use the standard library. From the repository root:

```powershell
python -m venv .venv-airspace
& .\.venv-airspace\Scripts\python.exe -m pip install numpy scipy 'shapely>=2' PyYAML
& .\.venv-airspace\Scripts\python.exe app/scripts/airspace_roads.py ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
& .\.venv-airspace\Scripts\python.exe app/scripts/airspace_zones.py
& .\.venv-airspace\Scripts\python.exe app/scripts/road_ports.py --count 40 --archive ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
& .\.venv-airspace\Scripts\python.exe app/scripts/road_routes.py --grid-m 5
& .\.venv-airspace\Scripts\python.exe app/scripts/validate_road_routes.py
```

These commands use current code and inputs, so they need not reproduce the historical snapshot byte-for-byte. The source ZIP is required. Zone refresh requires internet access and the existing manifest; failure to download permanent zones retains old output and exits unsuccessfully. A 404 from the temporary-zone tile is recorded as unavailable, not unrestricted. After refreshing zones, regenerate the mesh too.

Outputs go to `app/public/airspace/`. Inspect source provenance, route input hashes, and audit reports. See [port selection](road-ports-method.md). `node app/scripts/build_claude_artifact.mjs` builds the single-file HTML; the stored original artifact contains 40 candidates, 286 routes, and the three conditional mesh layers without external data requests. Browser check: `node app/scripts/claude_artifact_smoke.mjs`.
