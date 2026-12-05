# Why these routes were selected

Reviewed: 2026-12-05. Scope: the hypothetical candidates in `app/public/airspace-expanded/` shipped with `360f66f`. Labels distinguish **external fact**, **implementation fact**, **calculation**, **design assumption**, and **unverified**. A link to code proves which parameter was used; it does not establish that the parameter is safe or commercially optimal.

**These are distance-oriented candidates inside explicit carriageway polygons, avoiding the supplied zones and building model. They are not authorized flight routes or an optimum incorporating actual demand, energy and accident risk.** Operational deployment requires replacing the assumptions below with operator, aircraft and site evidence.

## 1. Why carriageway airspace

The user requested carriageway-based routing. Explicit polygons make that constraint testable; widening an arbitrary road centerline could accidentally include sidewalks and buildings. This is a design choice, not a finding that roads are safer than rivers, utility corridors or private-property routes. No comparative ground-risk assessment has been performed.

Flying over a road does not, by itself, require a road-use permit; related work such as placing warning signs can require separate procedures. This does not waive aviation requirements or establish the absence of people and vehicles. [Cabinet Secretariat administrative-procedure casebook, June 2025, p.8](https://www.cas.go.jp/jp/seisaku/drone_platform/pdf/202506_drone_jirei.pdf#page=8) (**external fact**).

The extractor accepts explicit LOD2 `TrafficArea` codes `1000 / 1010 / 1020 / 1030 / 1070 / 1130`: carriageway, lane, carriageway intersection, transition section, passing place and service road. It does not substitute sidewalk, railway or undifferentiated LOD1 road footprints. Tunnels and underpasses are excluded. Bridges/elevated roads remain flagged because their vertical relationship is unresolved. Port selection avoids their vicinity, but **the complete route network is not proven to avoid them**. [Extractor](../../app/scripts/airspace_roads.py), [source provenance and code labels](../../app/public/airspace-expanded/roads.provenance.json) (**implementation fact**).

## 2. Map evidence and exclusions

| Input or rule | Evidence and use | Limit |
|---|---|---|
| PLATEAU Shibuya 2025 CityGML | [Official distribution](https://www.mlit.go.jp/plateau/open-data/); [archive hash and processing record](../../app/public/airspace-expanded/expanded-region.json). 89,170 retained buildings and 5,709 road polygons (**calculation**) | Buildings use the first LOD0 ring and measured height. Terrain, full geometry, wires and trees are not established |
| Study rectangle | x=-4,800..2,500 m; z=-2,900..4,600 m. 7,300 x 7,500 / 1,000,000 = **54.75 km2** (**calculation**) | This is not Shibuya's administrative area or a claim of complete source coverage |
| Screening/display mesh | 25 m; 292 x 300 = **87,600 cells**. 13 land-use cells remain unknown and are not candidates (**calculation**) | Separate from the 5 m routing grid. Cell-center classification does not certify a whole cell |
| Official reference zones | 37 polygons / 19 facilities extracted; URLs, times and hashes in [provenance](../../app/public/airspace-expanded/official-zones.provenance.json) (**calculation**) | Gazette boundaries take precedence. The temporary-zone endpoint returned 404: absence of restrictions is not established |
| Zone exclusion policy | Avoid all supplied reference-zone polygons because no exception/consent evidence is supplied (**design assumption**) | The law has exceptions and notification procedures; these are not areas where nobody can ever fly. [National Police Agency](https://www.npa.go.jp/bureau/security/kogatamujinki/index.html) |
| Building model | Candidate edges require the model's 5 m vertical clearance and 2 m horizontal envelope (**design assumption**) | Neither is an aircraft-certified or statutory value. The downstream SPEC's 30 m building clearance is a different check |
| Missing/disconnected road geometry | Do not invent links across polygon gaps; retain failed requests (**implementation fact**) | A failure does not prove that no physical road exists. Check better source data and the site |

The aviation-law 150 m threshold is measured from the ground/water directly below the aircraft. [MLIT operator material, p.44](https://www.mlit.go.jp/koku/content/001972180.pdf#page=44) (**external fact**). Here, 60 / 100 / 140 m share an assumed flat datum; actual AGL is **unverified**. Thus **140 m in this model does not establish compliance with a 150 m AGL threshold**. DID/BVLOS procedures and the conditions for Category III flight over third parties remain separate requirements. The presence or absence of an assistant alone does not determine the category. [MLIT flight-permission framework](https://www.mlit.go.jp/koku/koku_fr10_000042.html).

## 3. Why these 120 candidate ports

No customer parcel dataset was available. Building use and size serve as a **demand proxy**, followed by a connected-component and dispersion heuristic. The building-use attribute is defined by PLATEAU; the mapping from use to delivery demand is our assumption. [PLATEAU attribute definition](https://www.mlit.go.jp/plateaudocument02/tocC/tocC_03/tocC_03_02/tocC_03_02_02/), [selection code](../../app/scripts/road_ports.py), [actual settings and candidates](../../app/public/airspace-expanded/road-ports.json).

```text
building mass = min(100000, footprint area * storeys proxy) * use weight
site demand proxy = sum(building mass within 300 m)
selection score = 0.7 * demand percentile
                + 0.3 * min(distance to nearest selected attachment / 700 m, 1)
```

| Parameter | Value and rationale status |
|---|---|
| Storeys | Accept source attribute within 1..min(200,height/2+2). Otherwise, including sentinel 9999, use max(1,height/3.5). Prevents corrupt attributes dominating the proxy; not measured gross floor area (**design assumption**) |
| Per-building cap | 100,000 m2 equivalent, to limit concentration on one large building. Not calibrated to parcel records (**design assumption**) |
| Use weights | `401:1.0, 402:1.2, 403:0.6, 404:1.2, 411:0.7, 412:1.0, 413:1.0, 414:1.1, 415:0.7, 421:0.3, 422:0.3, 431:1.2`. Initial comparison weights intended to favor some commercial/logistics uses; no delivery-rate study supports these coefficients (**design assumption**) |
| Catchment, dispersion and blend | 300 m, 700 m and 0.7 / 0.3 balance scale and distribution. Not measured walking catchments, service areas or demand elasticities (**design assumption**) |
| Site screening | Height at least 6 m; footprint at least 50 m2; road attachment within 150 m horizontally; roof height+5 m below 140 m; outside supplied zones and elevated-road geometry (**design assumption**). Roof flatness, structural capacity and consent are unknown |
| Count of 120 | A comparison/display scale in response to the request for a larger network. Not the optimum port count inferred from demand |
| Preserve 40; target 100 in the main component | Preserve existing IDs and endpoint compatibility; prioritize connected examples. Main component is selected by seed count, then graph size (**design decision**) |
| Spacing | 50 m in the main selection phase, 180 m otherwise. These apply when adding candidates; preserved seeds are not forcibly relocated, so this is not a universal pairwise separation guarantee (**design assumption**) |
| Attachment height | Nearest valid study layer to 100 m above hypothetical roof+5 m. Building site and road-airspace endpoint are distinct (**implementation fact**) |

There were 10,757 eligible building sites, including 1,152 in the selected main component. [Selection provenance](../../app/public/airspace-expanded/road-ports.provenance.json) (**calculation**). `demand_score` is a percentile scaled to 0..100, not parcels/day, revenue or coverage. Nearby station names are display labels, not passenger-count weights.

These are not approved landing sites. `route_attach_position` is a point over the road; `site_position` is a representative building point. Their operational connector is **unverified**. A [provisional connector screen](../../app/public/airspace-expanded/road-site-connectors-method.md) now finds model-clear, direct site-to-road geometry for 38 of 40 original sites and 117 of 120 expanded sites. The first 5 m above each modeled roof is an explicitly unverified departure stem. The screen checks the available building and reference-zone geometry only; it does not establish a safe launch, permission, terrain clearance, or an operable flight path. [Original connector data](../../app/public/airspace/road-site-connectors.json), [expanded connector data](../../app/public/airspace-expanded/road-site-connectors.json) (**calculation**). For deployment, replace the proxy with observed origins, destinations, time windows and volumes, then restrict candidates to consented sites with validated access.

## 4. Why an individual path follows that geometry

1. Inset carriageway polygons by 2 m and expand zones/relevant buildings by 2 m. Test the entire edge, not only endpoints, against these geometries.
2. Place a 5 m XY grid at the study levels 60 / 100 / 140 m. Connect the eight horizontal neighbors and adjacent levels at the same XY. Reject edges that cut a road corner, cross a gap or intersect an obstacle.
3. Use horizontal distance as cost; ascent costs height difference x 1.5 and descent x 1.0. This discourages climbs; it is not an energy model.
4. Share a Dijkstra tree per departure for port pairs. A* handles small demonstration requests on the same weighted graph.
5. Replace same-level staircase sections with continuously checked straight shortcuts, preserving endpoints and altitude transitions. Prevent retained corners becoming sharper than their original angle. Fit tangent circles of radius 10 m where possible and recheck every exported segment.

[Search implementation](../../app/scripts/road_routes.py), [shortcut and fillet implementation](../../app/scripts/road_smoothing.py) (**implementation fact**). The 5 m grid is a resolution/compute tradeoff and eight neighbors allow diagonal progress. Narrow paths can be lost through sampling. Grid shortest paths plus local smoothing do **not** prove a globally shortest continuous 3D route, minimum flight time, minimum energy or minimum accident risk.

The search graph includes both horizontal directions and asymmetric up/down costs. Export requests include only one direction per unordered pair, in input order `i < j`. **7,140 requests are not 14,280 round trips.** The OD importer preserves exported directed edges; it does not automatically add their reverse. [OD conversion](../../engine/od/roads.mjs).

### Altitude, envelope, turns and ramps

| Value | Intended role | Evidence status |
|---|---|---|
| 60 / 100 / 140 m | Compare a nominal access level and levels 40 m below/above | Design assumption; not terrain-corrected or approved heights |
| 2 m horizontal / 5 m vertical | Keep modeled centerlines away from boundaries | Design assumption; not a crash footprint, statutory third-party distance or certified position-error budget |
| 1.5 ascent / 1.0 descent cost | Prefer less climbing for otherwise similar paths | Design assumption; not calibrated against payload, wind or battery tests |
| 10 m fillet radius | Reduce grid zigzags; retain corners if the circle does not fit instead of shrinking it | Design assumption; not Matrice 400 maneuver certification |
| Maximum 5-degree / 2 m arc subdivision | Represent circles as polylines; check chord-to-arc deviation plus 2 micrometers rounding allowance | Numerical geometry settings, not a GPS-accuracy claim |
| Trim at most 45% of each adjacent edge | Both endpoint trims remain below 100%, preventing overlapping fillets | Geometric construction condition, not an operating standard |
| 10% ramp grade | 40 m / 0.1 = 400 m horizontal travel; 100->140->100 m requires at least 800 m | Design assumption plus calculation; climb rate/acceleration/payload performance remain unverified |

For scale, a constant-speed circular turn at the SPEC's 15 m/s and a 10 m radius would require horizontal centripetal acceleration `v^2/r = 22.5 m/s2` (**calculation**). This is not a tested aircraft maneuver. Smoother-looking geometry does not establish that the current nominal speed is flyable; corner speed profiles and dynamics must be validated.

[Ramp generation](../../app/scripts/road_ramps.py) preserves the fixed-level route's horizontal shape and changes altitude along accumulated road distance. Insufficient length becomes a failed request, not an invented detour or vertical substitute. Primary-route vertical transitions and separately stored ramp candidates are different objects.

## 5. Recounted results and denominators

These are **calculations under supplied maps and assumptions**, not market size or simultaneous capacity. The [standard-library recount script](../../app/scripts/audit_route_evidence.py) reads the stored data and recomputes current counts and turns. Its [saved output](route-counts.json) records the input hashes and values used here.

| Metric | Result and denominator |
|---|---|
| Candidate pairs | 120 x 119 / 2 = 7,140 requests |
| Primary routes | 4,971 successful; 2,169 fail because the carriageway graph is disconnected |
| Why exactly 4,971 | Port component sizes are 100, 7 and thirteen singletons. 100 x 99 / 2 + 7 x 6 / 2 = 4,971. This reflects the placement heuristic, not citywide demand coverage |
| Separate demonstration | One synthetic road-internal route, excluded from 4,971 |
| Search graph | 27,096 XY points; 61,929 valid 3D nodes; 361,786 directed edges. Not the assembled OD graph |
| Fixed-level candidates | 14,506 successes / 21,420 requests: 60 m 4,570; 100 m 4,965; 140 m 4,971 |
| Stored fixed-level geometry | 4,965 records reference primary paths; 9,541 have additional geometry. These are not 14,506 distinct roads or new OD pairs |
| Ramp candidates | 4,127 successes / 14,280 requests: 60 m cruise 1,985; 140 m cruise 2,142 |
| Ramp failures | Insufficient length 5,414; unavailable fixed-level candidate 4,739; total 10,153 |
| Primary turns over 15 degrees | Prior 270,232 -> current 9,342; 96.543% reduction, with 0.0001-degree numerical tolerance |
| Fillets | 36,515 rounded corners; 9,342 retained. Zero turns above 90 degrees with that tolerance. No whole-route 10 m radius guarantee |
| Sum of lengths | Rounded per-route lengths sum to 3,849,918.155 m; coordinates sum to 3,849,918.142 m. Shared sections are counted repeatedly: neither is unique network length |

Historical numbers come from the [before/after record](../../app/public/airspace-expanded/road-smoothing-comparison.json). The script independently recounts current geometry; reproducing the historical comparison requires the recorded baseline commit and hashes.

Example `PORT-P01-P03`: the weighted grid path between the unchanged P01/P03 road attachments cost 1,068.259 m-equivalent. Smoothing produces a 1,019.522 m polyline, with 62 -> 0 turns over 15 degrees and nine rounded corners. `weighted_graph_cost_m` describes the pre-smoothing graph path, so it need not equal the final length. This is not evidence that those facilities are customers (**calculation**).

## 6. Reproduction and audit scope

```powershell
# No network access or third-party Python packages: recount data, hashes and turns.
python app/scripts/audit_route_evidence.py
python app/scripts/audit_route_evidence.py --route PORT-P01-P03
```

For continuous map-containment and interference checks, use Python with numpy, scipy, shapely 2+ and PyYAML. Counting and geometry validation are different checks.

```powershell
python app/scripts/validate_road_routes.py --data-dir app/public/airspace-expanded --building-path app/public/airspace-expanded/plateau_buildings.json
python app/scripts/validate_road_altitudes.py --data-dir app/public/airspace-expanded
python app/scripts/validate_altitude_candidates.py --data-dir app/public/airspace-expanded
python app/scripts/validate_road_ramps.py --data-dir app/public/airspace-expanded
python app/scripts/validate_ramps_independent.py --data-dir app/public/airspace-expanded
```

The [dataset README](../../app/public/airspace-expanded/README.md) provides generation order and saved audit reports. Match input hashes and denominators. Independent validation implementations still consume **the same source maps**; they do not independently establish real-world map accuracy.

Keep saved ports when regenerating routes. New port selection requires the original archive and the selection-time SPEC: `road_ports.py` currently uses legacy SPEC stations for naming and does not complete against the station-free OD SPEC. This does not affect route regeneration from existing port data. Fix labeling and revalidate site selection before presenting fresh demand-driven placement as reproducible against current SPEC.

## 7. Evidence required for deployment

1. **Demand and sites:** compare the proxy with actual request volumes/time windows; validate consent, roof suitability and site-to-airspace connectors.
2. **Terrain and restrictions:** calculate AGL from DEM/building base elevations; check roads, wires and bridges; verify gazettes, airport, emergency and temporary restrictions at operating time.
3. **Aircraft-specific geometry:** determine envelope, obstacle clearance, turns, grade, wind limits, position uncertainty and crash footprints from the aircraft/payload/operation. Do not reuse 2 / 5 / 10 m and 10% as certified values.
4. **Assembled trajectories and schedules:** the OD engine rounds coordinates to 1 cm and joins edges from different candidates. Original-path containment and turn checks do not automatically certify the assembled flights. Validate final geometry, dynamics, separation and ground risk. [OD conversion](../../engine/od/roads.mjs), [operating assumptions](OPERATING_ASSUMPTIONS.md).

The demonstrated capability is reproducible candidate generation and failure reporting using source-derived roads, buildings and reference zones. Real operations require the additional evidence above.

## 8. Can more routes be added, including narrow streets?

Yes, but distinguish **more variants of an existing pair**, **new reachable pairs**, and **more geographic coverage**. More layers or parallel candidates can increase file counts without creating another reachable origin-destination pair. The current 4,971 is the ceiling for connected unordered pairs among the current 120 endpoints in the current graph, not a physical limit for Tokyo.

There is no rule in the extractor saying that a narrow street cannot be a carriageway. The source contains 28,544 `Road` objects, but only 3,343 have extracted explicit LOD2 carriageway polygons. Observed `TrafficArea` counts are 3,456 carriageway (`1000`), 1,900 carriageway-intersection (`1020`) and 3,505 sidewalk (`2000`). Counts of Road objects, TrafficAreas and polygons have different denominators. Missing LOD2 detail is not proof of a legal non-carriageway classification. [Source extraction record](../../app/public/airspace-expanded/roads.provenance.json).

Narrow paths can also disappear later. A 2 m inset on both sides removes a simple corridor at or below roughly 4 m width; a wider surviving corridor can still fall between 5 m lattice lines. This follows from the geometry/settings, not a statutory minimum street width. Finer grids cannot recover absent source polygons or a corridor already eliminated by the envelope. See [expansion experiment](EXPANSION_FEASIBILITY.md) for measured, fixed-clearance results.

The next decision should follow the failure source: obtain finer carriageway geometry for missing source detail; test finer or adaptive sampling for discretization losses; validate different aircraft envelopes with actual performance evidence; add new verified sites for uncovered demand. Do not relabel sidewalks or remove official-zone exclusions just to inflate the route count.
