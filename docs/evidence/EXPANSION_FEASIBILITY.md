# Can the network gain more routes without weakening its constraints?

**Yes. A finer grid recovered 24 additional connected port pairs in a read-only experiment, keeping the same maps, endpoints and clearance assumptions. Most current failures remained.** This is evidence for targeted improvements, not a claim that 24 new operational routes have been delivered.

Date: 2026-12-05. Baseline data: `360f66f`. Work was performed in a separate evidence branch; `main`, route files and runtime parameters were not changed. See [route decisions](ROUTE_DECISIONS.md) for the full evidence classification and source limitations. The [saved experiment output](grid-study.json) retains exact input hashes, counts and a repeat run's timings. Timings are local observations, not benchmarks or service-level promises.

## Measured grid experiment

Both trials used the same source polygons, official zones, building model, 60/100/140 m levels, 2 m horizontal envelope and 5 m vertical clearance. All 120 original attachment coordinates remained exact valid endpoints: no moving a port into a newly reachable region. Only XY lattice spacing changed. Graph edges still receive continuous containment/interference checks from the existing planner.

| Metric | 5 m baseline | 2.5 m experiment |
|---|---:|---:|
| XY lattice points | 27,096 | 108,205 |
| Valid 3D nodes | 61,929 | 247,626 |
| Directed edges | 361,786 | 1,784,230 |
| Active graph components | 1,528 | 1,349 |
| Port groups | 100, 7, thirteen singletons | 100, 10, ten singletons |
| Reachable unordered pairs | 4,971 / 7,140 | 4,995 / 7,140 |
| Unavailable original endpoints | 0 | 0 |
| Local graph-construction time, saved observation | 3.276 s | 10.482 s |

All table values are **calculations/observations**, not external benchmarks. The increase is `4,995 - 4,971 = 24`, or `24 / 4,971 = 0.483%`. The smaller second component grows from seven to ten candidate ports; `C(10,2)-C(7,2)=45-21=24`. There are still 2,145 disconnected requests. Runtime depends on machine/load and excludes full all-pairs path extraction, smoothing, audit and packaging.

This graph has reciprocal connectivity: horizontal edges exist in both directions, and vertical edges exist both ways with different costs. Component membership therefore establishes graph reachability for these endpoints. It does not establish final smoothed candidates, ramp feasibility, dynamics, scheduling, ground risk or permission. Those stages must run before a candidate can replace a released route.

Reproduce from the repository root with the route-planner Python dependencies (`numpy`, `scipy`, `shapely >= 2`, `PyYAML`):

```powershell
python app/scripts/audit_route_evidence.py --grid-study
```

The command prints SHA-256 hashes of the exact input files and library version. It writes nothing unless `--output` is explicitly provided; it never rewrites route datasets. Ordinary recount mode needs only the Python standard library.

## Why a narrow street may be missing

| Stage | What the evidence says | Correct next action |
|---|---|---|
| Source detail | The archive contains 28,544 `Road` objects, but only 3,343 have extracted explicit LOD2 carriageway polygons. A Road object without those polygons can disappear from this routing input | Inspect that street's source GML, LOD coverage and classification; acquire an authoritative detailed boundary or survey. Do not infer that it legally is not a road |
| Classification | Accepted codes already include carriageway, lanes, intersections, transition sections, passing places and service roads. Source counts show `1000` carriageway 3,456 and `1020` carriageway-intersection 1,900. `2000` sidewalk 3,505 is excluded | Determine whether a specific missing feature is genuinely a sidewalk or merely lacks explicit carriageway detail. Narrowness itself is not an exclusion code |
| Structures | Tunnels/underpasses are excluded; bridges/elevated-road heights remain unresolved | Obtain vertical geometry and obstacle evidence; do not treat a plan-view crossing as clear airspace |
| Envelope | Insetting each side by 2 m removes a simple corridor roughly 4 m wide or narrower. Raw union area is 1,202,003.695 m2; after the inset, 676,391.086 m2, before zone/building exclusion | Keep the envelope unless aircraft/position-error evidence supports another value. The removed area is not a legal no-fly-area estimate |
| Grid | Some surviving narrow corridors fall between 5 m lattice lines. The 2.5 m trial confirms that sampling accounts for some lost connections | Evaluate finer/adaptive sampling or geometry-derived connectivity, with the same continuous edge checks |
| Restrictions/obstacles | Official zones and building intersections can still block the link | Verify source accuracy and applicable authorization; do not silently erase constraints |
| Endpoints | Current ports occupy a small subset of graph components | Choose new sites using actual demand and verified connectors, then separately measure coverage and reachability |

Counts of Road objects, TrafficAreas and output polygons refer to different entities. The extracted output has 5,709 polygons; repaired/unioned raw carriageway geometry has 52 polygon components. These 52 are not the 1,528 valid 3D graph components: inset, source shape, grid, zones and buildings can fragment the graph further. Sources: [road provenance](../../app/public/airspace-expanded/roads.provenance.json), [extractor](../../app/scripts/airspace_roads.py), [planner](../../app/scripts/road_routes.py), and the reproducible experiment above.

## Recommended next experiment

Keep `main` unchanged. On an experiment branch, generate and audit candidates for the 24 recovered pairs with unchanged endpoints and clearance. Compare new geometry, length, turns and ramp eligibility before proposing a merge. In parallel, inspect the actual source geometries around disconnected high-demand sites. Missing source coverage and a corridor eliminated by the envelope cannot be fixed by increasing lattice density.

More parallel variants, more altitude candidates and more ports should be reported separately. None is a proxy for simultaneous capacity or revenue. A bigger geographic rectangle also does not add source coverage from adjacent municipalities.
